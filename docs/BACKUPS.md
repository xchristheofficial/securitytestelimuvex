# Backups

A backup is one encrypted file holding the whole database and every uploaded file. Restoring needs two keys: `BACKUP_KEY` to open it, and the `DATA_ENCRYPTION_KEY` in use when it was made, because uploaded files and the most sensitive fields stay encrypted inside it.

## Make one

| With Docker | Without |
| --- | --- |
| `docker compose run --rm backup` | `npm run db:backup` |

With Docker, let the container write to the folder first: `mkdir -p backups && sudo chown 1000:1000 backups`.

Each new backup is read back and checked before it counts. The newest 14 are kept (`BACKUP_KEEP`); older ones are deleted. Run it every night, for example with cron:

```
15 1 * * *  cd /srv/elimuvex && docker compose run --rm backup >> /var/log/elimuvex-backup.log 2>&1
```

**Copy the files to another place.** A backup on the same server is lost with it. The files are encrypted, so ordinary cloud storage is fine as long as the keys are not kept there too.

## Check one

`docker compose run --rm backup verify /backups/<file>` or `npm run db:backup -- verify <file>`. It fails on any altered or missing byte.

## Restore

A restore refuses to touch a database or file folder that already holds anything.

On a new server with Docker:

1. Put the project, your saved `.env` and the backup file in place. Do not start the app yet.
2. `docker compose up -d db`
3. `docker compose run --rm backup restore /backups/<file>`
4. `docker compose up -d --build`

Without Docker, point the connection addresses at a new database name and `STORAGE_DIR` at an empty folder, run `npm run db:backup -- restore <file>`, then start the server with the same settings.

**Practise this once a term** on a spare machine. Sign in afterwards, then open a health record and an uploaded file. That proves you still have the right keys.

## Settings

| Setting | Meaning |
| --- | --- |
| `BACKUP_KEY` | 32 random bytes in base64. Required |
| `BACKUP_DIR` | Where backups go. Default `backups/` |
| `BACKUP_KEEP` | How many to keep. Default 14 |
| `BACKUP_DATABASE_URL` | Another login for backups. It must be able to read every row. Default `ADMIN_DATABASE_URL` |
| `PG_BIN` | Folder with `pg_dump` and `pg_restore`, if they are not on the PATH. They must be at least as new as the database server |
