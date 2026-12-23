import { schemas as S } from '@elimuvex/shared';
import type { Tx } from '../db.ts';
import { conflict } from '../errors.ts';
import type { Router } from '../http.ts';
import { crud } from './academics.ts';
import { guardianUsers } from './people.ts';

export function transportRoutes(r: Router) {
  const write = 'transport.manage' as const;
  crud(r, { path: '/transport/vehicles', table: 'vehicles', schema: S.vehicleInput, read: write, write, order: 'registration', label: 'vehicles' });
  r.get('/transport/routes', { perm: 'member', summary: 'Routes: all for transport staff, own children otherwise' }, async ({ tx }) => {
    const routes = await tx.q(`select r.*, v.registration, v.capacity, (select count(*) from route_riders x where x.school_id = r.school_id and x.route_id = r.id) as riders from routes r left join vehicles v on v.school_id = r.school_id and v.id = r.vehicle_id where app.has_perm('transport.manage') or r.id in (select route_id from route_riders where student_id in (select app.own_student_ids())) order by r.name`);
    const ids = routes.map((x) => x.id);
    const stops = await tx.q('select * from route_stops where route_id = any($1) order by position', [ids]);
    const riders = await tx.q(`select x.route_id, x.stop_id, s.id, s.first_name, s.last_name, c.name as class_name from route_riders x join students s on s.school_id = x.school_id and s.id = x.student_id left join classes c on c.school_id = s.school_id and c.id = s.class_id where x.route_id = any($1) and (app.has_perm('transport.manage') or s.id in (select app.own_student_ids())) order by s.last_name`, [ids]);
    const trips = await tx.q('select t.* from trips t where t.route_id = any($1) and t.on_date = app.today()', [ids]);
    return routes.map((x) => ({ ...x, stops: stops.filter((s) => s.route_id === x.id), students: riders.filter((s) => s.route_id === x.id), trips: trips.filter((t) => t.route_id === x.id) }));
  });
  r.post('/transport/routes', { perm: write, body: S.routeInput, summary: 'Add a route' }, ({ tx, body }) => tx.insert('routes', body));
  r.put('/transport/routes/:id', { perm: write, body: S.routeInput, summary: 'Edit a route' }, ({ tx, body, params }) => tx.update('routes', params.id, body));
  r.post('/transport/routes/:id/stops', { perm: write, body: S.stopInput, summary: 'Add a stop' }, async ({ tx, body, params }) => tx.insert('route_stops', { ...body, route_id: params.id, position: (await tx.one('select coalesce(max(position), 0) + 1 n from route_stops where route_id = $1', [params.id])).n }));
  r.delete('/transport/stops/:id', { perm: write, summary: 'Remove an unused stop' }, async ({ tx, params }) => { if (await tx.maybe('select 1 from route_riders where stop_id = $1 limit 1', [params.id])) throw conflict('Students still use this stop. Move them first.'); await tx.remove('route_stops', params.id); });
  r.put('/transport/routes/:id/riders', { perm: write, body: S.riderInput, summary: 'Give a student a seat; refuses when the vehicle is full' }, async ({ tx, body, params }) => {
    await tx.lock(`route:${params.id}`);
    const route = await tx.one('select v.capacity, v.registration, (select count(*) from route_riders x where x.route_id = r.id and x.student_id <> $2) n from routes r left join vehicles v on v.school_id = r.school_id and v.id = r.vehicle_id where r.id = $1', [params.id, body.student_id]);
    if (route.capacity && route.n >= route.capacity) throw conflict(`${route.registration} is full (${route.capacity} seats).`);
    await tx.q('insert into route_riders (school_id, student_id, route_id, stop_id) values (app.school_id(), $1, $2, $3) on conflict (school_id, student_id) do update set route_id = excluded.route_id, stop_id = excluded.stop_id', [body.student_id, params.id, body.stop_id]);
    return { ok: true };
  });
  r.delete('/transport/riders/:studentId', { perm: write, summary: 'Take a student off transport' }, async ({ tx, params }) => { await tx.one('delete from route_riders where student_id = $1 returning student_id', [params.studentId]); });

  // ---- trips: a trip cannot end while a child who boarded has not been signed off
  r.post('/transport/routes/:id/trips', { perm: write, body: S.tripInput, summary: 'Start a trip with the riders on this route' }, async ({ tx, ctx, body, params }) => {
    const { today } = await tx.one('select app.today() today');
    if (await tx.maybe('select 1 from trips where route_id = $1 and on_date = $2 and direction = $3', [params.id, today, body.direction])) throw conflict('That trip was already started today.');
    const t = await tx.insert('trips', { route_id: params.id, on_date: today, direction: body.direction, started_by: ctx.user.id });
    await tx.q('insert into trip_riders (school_id, trip_id, student_id) select school_id, $1, student_id from route_riders where school_id = app.school_id() and route_id = $2', [t.id, params.id]);
    return t;
  });
  const riders = (tx: Tx, id: string) => tx.q('select x.*, s.first_name, s.last_name, st.name as stop from trip_riders x join students s on s.school_id = x.school_id and s.id = x.student_id left join route_riders rr on rr.school_id = x.school_id and rr.student_id = x.student_id left join route_stops st on st.school_id = rr.school_id and st.id = rr.stop_id where x.trip_id = $1 order by st.position, s.last_name', [id]);
  r.get('/transport/trips/:id', { perm: write, summary: 'Trip with boarding status' }, async ({ tx, params }) => ({ ...await tx.one('select t.*, r.name as route from trips t join routes r on r.school_id = t.school_id and r.id = t.route_id where t.id = $1', [params.id]), riders: await riders(tx, params.id) }));
  r.post('/transport/trips/:id/riders', { perm: write, body: S.boardingInput, idempotent: true, summary: 'Record boarding, getting off, or no-show; parents are told' }, async ({ tx, params, body }) => {
    const t = await tx.one('select ended_at from trips where id = $1', [params.id]);
    if (t.ended_at) throw conflict('This trip has ended.');
    const set = { board: 'boarded_at = now(), no_show = false', alight: 'alighted_at = now()', no_show: 'no_show = true' }[body.action];
    const guard = { board: 'boarded_at is null', alight: 'boarded_at is not null and alighted_at is null', no_show: 'boarded_at is null' }[body.action];
    const done = await tx.maybe(`update trip_riders set ${set} where trip_id = $1 and student_id = $2 and ${guard} returning student_id`, [params.id, body.student_id]);
    if (!done) throw conflict('That does not follow from what is already recorded for this student.');
    const s = await tx.one('select first_name from students where id = $1', [body.student_id]);
    await tx.notify(await guardianUsers(tx, [body.student_id]), `${s.first_name} ${{ board: 'boarded the bus', alight: 'got off the bus', no_show: 'was not at the bus stop' }[body.action]}`, null, '/transport');
    return { ok: true };
  });
  r.post('/transport/trips/:id/end', { perm: write, summary: 'End a trip once every child is accounted for' }, async ({ tx, params }) => {
    await tx.one('select id from trips where id = $1 and ended_at is null for update', [params.id], 'This trip has already ended.');
    const aboard = await tx.q('select s.first_name, s.last_name from trip_riders x join students s on s.school_id = x.school_id and s.id = x.student_id where x.trip_id = $1 and x.boarded_at is not null and x.alighted_at is null', [params.id]);
    if (aboard.length) throw conflict(`Still on the bus: ${aboard.map((a) => `${a.first_name} ${a.last_name}`).join(', ')}. Check the vehicle before ending the trip.`);
    const waiting = await tx.q('select 1 from trip_riders where trip_id = $1 and boarded_at is null and not no_show', [params.id]);
    if (waiting.length) throw conflict(`${waiting.length} students are neither boarded nor marked as a no-show.`);
    return tx.update('trips', params.id, { ended_at: new Date() });
  });
}
