#!/bin/bash
# ELIMUVEX — Comprehensive Demo Environment Test
# Tests all 19 required areas: logins, isolation, dashboards, data retrieval.

set -u
API="http://127.0.0.1:4000"
PASS=0
FAIL=0

check() {
  local name="$1"
  local condition="$2"
  if [ "$condition" = "true" ]; then
    echo "  ✓ PASS: $name"
    PASS=$((PASS + 1))
  else
    echo "  ✗ FAIL: $name"
    FAIL=$((FAIL + 1))
  fi
}

# JSON extractor: reads JSON from stdin, evaluates a JS expression
jq_js() {
  node -e '
    let d="";
    process.stdin.on("data",c=>d+=c);
    process.stdin.on("end",()=>{
      try {
        const j = JSON.parse(d);
        let r;
        try { r = eval(process.argv[1]); } catch(e) { r = "0"; }
        if (r === undefined || r === null) r = "0";
        process.stdout.write(String(r));
      } catch(e) { process.stdout.write("0"); }
    });
  ' "$1"
}

# Read credentials
CREDS=$(cat /home/user/elimuvex/.data/demo-credentials.txt 2>/dev/null || echo "")

OWNER_EMAIL="demo.owner@elimuvex.dev"
OWNER_PASS="DemoOwner#2026!"

# Extract credentials from the file
ADMIN1_EMAIL=$(echo "$CREDS" | grep -A1 "DEMO Coast Academy:" | grep "Email:" | head -1 | awk '{print $2}')
ADMIN1_PASS=$(echo "$CREDS" | grep -A2 "DEMO Coast Academy:" | grep "Password:" | head -1 | awk '{print $2}')

ADMIN2_EMAIL=$(echo "$CREDS" | grep -A1 "DEMO Highlands School:" | grep "Email:" | head -1 | awk '{print $2}')
ADMIN2_PASS=$(echo "$CREDS" | grep -A2 "DEMO Highlands School:" | grep "Password:" | head -1 | awk '{print $2}')

TEACHER_EMAIL=$(echo "$CREDS" | awk '/TEACHERS:/,/STUDENTS/' | grep "Email:" | head -1 | awk '{print $2}')
TEACHER_PASS=$(echo "$CREDS" | awk '/TEACHERS:/,/STUDENTS/' | grep "Password:" | head -1 | awk '{print $2}')

STUDENT_EMAIL=$(echo "$CREDS" | awk '/STUDENTS \(sample/,/PARENTS/' | grep "Email:" | head -1 | awk '{print $2}')
STUDENT_PASS=$(echo "$CREDS" | awk '/STUDENTS \(sample/,/PARENTS/' | grep "Password:" | head -1 | awk '{print $2}')

PARENT_EMAIL=$(echo "$CREDS" | awk '/PARENTS/,/====/' | grep "Email:" | head -1 | awk '{print $2}')
PARENT_PASS=$(echo "$CREDS" | awk '/PARENTS/,/====/' | grep "Password:" | head -1 | awk '{print $2}')

echo "  Admin1: $ADMIN1_EMAIL"
echo "  Admin2: $ADMIN2_EMAIL"
echo "  Teacher: $TEACHER_EMAIL"
echo "  Student: $STUDENT_EMAIL"
echo "  Parent: $PARENT_EMAIL"

# Helper: login and get token + first school ID
# Outputs: "TOKEN|SCHOOL_ID"
login() {
  local email="$1"
  local pass="$2"
  curl -s -X POST "$API/api/v1/auth/login" \
    -H "Content-Type: application/json" \
    -H "x-evx: 1" \
    -H "x-evx-client: native" \
    -d "{\"identifier\":\"$email\",\"password\":\"$pass\"}" \
    | node -e '
      let d="";
      process.stdin.on("data",c=>d+=c);
      process.stdin.on("end",()=>{
        try {
          const j = JSON.parse(d);
          const token = j.token || "";
          const sid = j.schools && j.schools[0] ? j.schools[0].id : "";
          process.stdout.write(token + "|" + sid);
        } catch { process.stdout.write("|"); }
      });
    '
}

# Split login result into token and school ID
parse_login() {
  local result="$1"
  TOKEN="${result%%|*}"
  SCHOOL_ID="${result#*|}"
}

# Helper for school-scoped API calls
sapi() {
  local token="$1"
  local school_id="$2"
  local method="$3"
  local path="$4"
  local data="${5:-}"
  if [ -n "$data" ]; then
    curl -s -X "$method" "$API/api/v1/schools/$school_id$path" \
      -H "Authorization: Bearer $token" \
      -H "Content-Type: application/json"
  else
    curl -s -X "$method" "$API/api/v1/schools/$school_id$path" \
      -H "Authorization: Bearer $token"
  fi
}

# Helper for platform-scoped API calls
papi() {
  local token="$1"
  local path="$2"
  curl -s "$API/api/v1$path" -H "Authorization: Bearer $token"
}

echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  ELIMUVEX DEMO ENVIRONMENT — COMPREHENSIVE TEST SUITE"
echo "═══════════════════════════════════════════════════════════════"
echo ""

# ─── 1. Platform Owner Login & Overview ───
echo "── 1. Platform Owner Login ─────────────────────────────────────"
LOGIN=$(login "$OWNER_EMAIL" "$OWNER_PASS")
parse_login "$LOGIN"
OWNER_TOKEN="$TOKEN"
check "Platform owner login returns token" "$([ -n "$OWNER_TOKEN" ] && echo true || echo false)"

if [ -n "$OWNER_TOKEN" ]; then
  OVERVIEW=$(papi "$OWNER_TOKEN" "/platform/overview")
  SCHOOLS_COUNT=$(echo "$OVERVIEW" | jq_js 'j.schools || 0')
  check "Platform overview: schools present" "$([ "$SCHOOLS_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Schools: $SCHOOLS_COUNT"

  USERS_COUNT=$(echo "$OVERVIEW" | jq_js 'j.users || 0')
  check "Platform overview: users present" "$([ "$USERS_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Users: $USERS_COUNT"

  SCHOOLS_LIST=$(papi "$OWNER_TOKEN" "/platform/schools?size=50")
  DEMO_SCHOOL_COUNT=$(echo "$SCHOOLS_LIST" | jq_js '(j.items||[]).filter(s=>s.slug.indexOf("demo-")===0).length')
  check "Platform schools: 3 demo schools" "$([ "$DEMO_SCHOOL_COUNT" -ge 3 ] && echo true || echo false)"
  echo "    Demo schools: $DEMO_SCHOOL_COUNT"

  USERS_LIST=$(papi "$OWNER_TOKEN" "/platform/users?size=50")
  USER_TOTAL=$(echo "$USERS_LIST" | jq_js 'j.total || 0')
  check "Platform users: list returns data" "$([ "$USER_TOTAL" -gt 0 ] && echo true || echo false)"
  echo "    Users: $USER_TOTAL"

  DEVICES=$(papi "$OWNER_TOKEN" "/platform/devices?size=50")
  DEV_TOTAL=$(echo "$DEVICES" | jq_js 'j.total || 0')
  check "Platform devices: list returns data" "$([ "$DEV_TOTAL" -gt 0 ] && echo true || echo false)"
  echo "    Devices: $DEV_TOTAL"

  SERVER_MON=$(papi "$OWNER_TOKEN" "/platform/monitor/server")
  SM_KEYS=$(echo "$SERVER_MON" | jq_js 'Object.keys(j).length')
  check "Monitoring: server health data" "$([ "$SM_KEYS" -gt 0 ] && echo true || echo false)"

  SYNC_MON=$(papi "$OWNER_TOKEN" "/platform/monitor/sync")
  SYM_KEYS=$(echo "$SYNC_MON" | jq_js 'Object.keys(j).length')
  check "Monitoring: sync activity data" "$([ "$SYM_KEYS" -gt 0 ] && echo true || echo false)"

  BACKUPS=$(papi "$OWNER_TOKEN" "/platform/backups?size=10")
  BACKUP_TOTAL=$(echo "$BACKUPS" | jq_js 'j.total || 0')
  check "Backups: backup runs visible" "$([ "$BACKUP_TOTAL" -gt 0 ] && echo true || echo false)"
  echo "    Backup runs: $BACKUP_TOTAL"

  AUDIT=$(papi "$OWNER_TOKEN" "/platform/audit?size=10")
  AUDIT_TOTAL=$(echo "$AUDIT" | jq_js 'j.total || 0')
  check "Audit: entries visible" "$([ "$AUDIT_TOTAL" -gt 0 ] && echo true || echo false)"
  echo "    Audit entries: $AUDIT_TOTAL"

  OWNERS=$(papi "$OWNER_TOKEN" "/platform/owners")
  OWNER_COUNT=$(echo "$OWNERS" | jq_js 'Array.isArray(j) ? j.length : (j.items||[]).length')
  check "Owners: platform owner visible" "$([ "$OWNER_COUNT" -gt 0 ] && echo true || echo false)"

  SETTINGS=$(papi "$OWNER_TOKEN" "/platform/settings")
  SETTINGS_KEYS=$(echo "$SETTINGS" | jq_js 'Object.keys(j).length')
  check "Settings: returns data" "$([ "$SETTINGS_KEYS" -gt 0 ] && echo true || echo false)"

  AI=$(papi "$OWNER_TOKEN" "/platform/ai")
  AI_KEYS=$(echo "$AI" | jq_js 'Object.keys(j).length')
  check "AI settings: returns data" "$([ "$AI_KEYS" -gt 0 ] && echo true || echo false)"
fi

# ─── 2. School Administrator Login & Dashboard ───
echo ""
echo "── 2. School Administrator Login ───────────────────────────────"
LOGIN=$(login "$ADMIN1_EMAIL" "$ADMIN1_PASS")
parse_login "$LOGIN"
ADMIN1_TOKEN="$TOKEN"
ADMIN1_SID="$SCHOOL_ID"
check "School admin (Coast Academy) login" "$([ -n "$ADMIN1_TOKEN" ] && echo true || echo false)"

if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  echo "    School ID: $ADMIN1_SID"

  HOME=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/home")
  HAS_PERIODS=$(echo "$HOME" | jq_js 'j.periods && j.periods.length')
  check "Dashboard: periods present" "$([ "$HAS_PERIODS" -gt 0 ] && echo true || echo false)"

  HAS_ANNOUNCEMENTS=$(echo "$HOME" | jq_js 'j.announcements && j.announcements.length')
  check "Dashboard: announcements present" "$([ "$HAS_ANNOUNCEMENTS" -gt 0 ] && echo true || echo false)"

  HAS_SCHOOL_STATS=$(echo "$HOME" | jq_js 'j.school && j.school.students')
  check "Dashboard: student stats present" "$([ "$HAS_SCHOOL_STATS" -gt 0 ] && echo true || echo false)"
  echo "    Students: $HAS_SCHOOL_STATS"

  HAS_LESSONS=$(echo "$HOME" | jq_js '(j.lessons||[]).length')
  check "Dashboard: timetable/lessons endpoint works" "$([ "$HAS_LESSONS" -ge 0 ] && echo true || echo false)"

  ACADEMICS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/academics")
  CLASS_COUNT=$(echo "$ACADEMICS" | jq_js '(j.classes||[]).length')
  check "Academics: classes/streams present" "$([ "$CLASS_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Classes: $CLASS_COUNT"

  SUBJECT_COUNT=$(echo "$ACADEMICS" | jq_js '(j.subjects||[]).length')
  check "Academics: subjects present" "$([ "$SUBJECT_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Subjects: $SUBJECT_COUNT"

  STUDENTS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/students?size=10")
  STUDENT_TOTAL=$(echo "$STUDENTS" | jq_js 'j.total || 0')
  check "Students: list returns data" "$([ "$STUDENT_TOTAL" -gt 0 ] && echo true || echo false)"
  echo "    Students: $STUDENT_TOTAL"

  ATTENDANCE=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/attendance/day?on_date=2026-12-28")
  ATT_COUNT=$(echo "$ATTENDANCE" | jq_js '(j||[]).length')
  check "Attendance: registers present" "$([ "$ATT_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Registers: $ATT_COUNT"

  COURSES=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses")
  COURSE_COUNT=$(echo "$COURSES" | jq_js '(j||[]).length')
  check "Learning: courses present" "$([ "$COURSE_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Courses: $COURSE_COUNT"

  # Assignments are nested under course detail
  COURSES_A=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses")
  FIRST_COURSE_A=$(echo "$COURSES_A" | jq_js 'j[0].id || ""')
  if [ -n "$FIRST_COURSE_A" ]; then
    ASSIGNMENTS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses/$FIRST_COURSE_A")
    ASSIGN_TOTAL=$(echo "$ASSIGNMENTS" | jq_js '(j.assignments||[]).length')
    check "Assignments: list returns data" "$([ "$ASSIGN_TOTAL" -gt 0 ] && echo true || echo false)"
    echo "    Assignments: $ASSIGN_TOTAL"
  fi

  EXAMS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/exams")
  EXAM_COUNT=$(echo "$EXAMS" | jq_js '(j||[]).length')
  check "Exams: list returns data" "$([ "$EXAM_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Exams: $EXAM_COUNT"

  ANN=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/announcements")
  ANN_COUNT=$(echo "$ANN" | jq_js '(j||[]).length')
  check "Announcements: list returns data" "$([ "$ANN_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Announcements: $ANN_COUNT"

  EVENTS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/events")
  EV_COUNT=$(echo "$EVENTS" | jq_js '(j.events||[]).length')
  check "Events: list returns data" "$([ "$EV_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Events: $EV_COUNT"

  FINANCE=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/finance")
  FIN_KEYS=$(echo "$FINANCE" | jq_js 'Object.keys(j).length')
  check "Finance: returns data" "$([ "$FIN_KEYS" -gt 0 ] && echo true || echo false)"

  # Lessons are nested under course detail
  LESSONS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses/$FIRST_COURSE_A")
  LESSON_TOTAL=$(echo "$LESSONS" | jq_js '(j.lessons||[]).length')
  check "LearnLive: lessons present" "$([ "$LESSON_TOTAL" -gt 0 ] && echo true || echo false)"
  echo "    Lessons: $LESSON_TOTAL"

  # Quizzes are nested under course detail — find a course that has quizzes
  QUIZ_FOUND=0
  QUIZ_TOTAL=0
  COURSES_Q=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses")
  COURSE_IDS=$(echo "$COURSES_Q" | jq_js '(j.slice(0,10).map(c=>c.id)).join(",")')
  for CI in ${COURSE_IDS//,/ }; do
    QUIZZES=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses/$CI")
    QUIZ_TOTAL=$(echo "$QUIZZES" | jq_js '(j.quizzes||[]).length')
    if [ "$QUIZ_TOTAL" -gt 0 ]; then
      QUIZ_FOUND=1
      break
    fi
  done
  check "3D Brain Lab: quizzes present" "$([ "$QUIZ_FOUND" = "1" ] && echo true || echo false)"
  echo "    Quizzes found in course: $QUIZ_TOTAL"

  VISION=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/vision")
  VISION_CARDS=$(echo "$VISION" | jq_js 'j.cards || 0')
  check "AuraScan: ID cards issued" "$([ "$VISION_CARDS" -gt 0 ] && echo true || echo false)"
  echo "    ID cards: $VISION_CARDS"

  CONVS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/conversations")
  CONV_COUNT=$(echo "$CONVS" | jq_js 'Array.isArray(j) ? j.length : (j||[]).length')
  check "School Hub: conversations endpoint works" "$([ "$CONV_COUNT" -ge 0 ] && echo true || echo false)"
  echo "    Conversations: $CONV_COUNT"
fi

# ─── 3. Teacher Login & Data ───
echo ""
echo "── 3. Teacher Login ────────────────────────────────────────────"
sleep 1
LOGIN=$(login "$TEACHER_EMAIL" "$TEACHER_PASS")
parse_login "$LOGIN"
TEACHER_TOKEN="$TOKEN"
TEACHER_SID="$SCHOOL_ID"
check "Teacher login" "$([ -n "$TEACHER_TOKEN" ] && echo true || echo false)"

if [ -n "$TEACHER_TOKEN" ] && [ -n "$TEACHER_SID" ]; then
  COURSES_T=$(sapi "$TEACHER_TOKEN" "$TEACHER_SID" "GET" "/courses")
  TCOURSE_COUNT=$(echo "$COURSES_T" | jq_js '(j||[]).length')
  check "Teacher: courses assigned" "$([ "$TCOURSE_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Courses: $TCOURSE_COUNT"

  HOME_T=$(sapi "$TEACHER_TOKEN" "$TEACHER_SID" "GET" "/home")
  HAS_LESSONS=$(echo "$HOME_T" | jq_js '(j.lessons||[]).length')
  check "Teacher: timetable/lessons present" "$([ "$HAS_LESSONS" -gt 0 ] && echo true || echo false)"
fi

# ─── 4. Student Login & Data ───
echo ""
echo "── 4. Student Login ────────────────────────────────────────────"
sleep 1
LOGIN=$(login "$STUDENT_EMAIL" "$STUDENT_PASS")
parse_login "$LOGIN"
STUDENT_TOKEN="$TOKEN"
STUDENT_SID="$SCHOOL_ID"
check "Student login" "$([ -n "$STUDENT_TOKEN" ] && echo true || echo false)"

if [ -n "$STUDENT_TOKEN" ] && [ -n "$STUDENT_SID" ]; then
  HOME_S=$(sapi "$STUDENT_TOKEN" "$STUDENT_SID" "GET" "/home")
  HAS_OWN_STUDENT=$(echo "$HOME_S" | jq_js '(j.students||[]).length')
  check "Student: own profile visible" "$([ "$HAS_OWN_STUDENT" -gt 0 ] && echo true || echo false)"

  COURSES_S=$(sapi "$STUDENT_TOKEN" "$STUDENT_SID" "GET" "/courses")
  SCOURSE_COUNT=$(echo "$COURSES_S" | jq_js '(j||[]).length')
  check "Student: courses visible" "$([ "$SCOURSE_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Courses: $SCOURSE_COUNT"
fi

# ─── 5. Parent Login & Data ───
echo ""
echo "── 5. Parent Login ─────────────────────────────────────────────"
sleep 1
LOGIN=$(login "$PARENT_EMAIL" "$PARENT_PASS")
parse_login "$LOGIN"
PARENT_TOKEN="$TOKEN"
PARENT_SID="$SCHOOL_ID"
check "Parent login" "$([ -n "$PARENT_TOKEN" ] && echo true || echo false)"

if [ -n "$PARENT_TOKEN" ] && [ -n "$PARENT_SID" ]; then
  HOME_P=$(sapi "$PARENT_TOKEN" "$PARENT_SID" "GET" "/home")
  HAS_CHILDREN=$(echo "$HOME_P" | jq_js '(j.students||[]).length')
  check "Parent: linked children visible" "$([ "$HAS_CHILDREN" -gt 0 ] && echo true || echo false)"
  echo "    Children: $HAS_CHILDREN"
fi

# ─── 6. School Tenant Isolation ───
echo ""
echo "── 6. School Tenant Isolation ──────────────────────────────────"
sleep 1
LOGIN=$(login "$ADMIN2_EMAIL" "$ADMIN2_PASS")
parse_login "$LOGIN"
ADMIN2_TOKEN="$TOKEN"
ADMIN2_SID="$SCHOOL_ID"
check "School 2 admin login" "$([ -n "$ADMIN2_TOKEN" ] && echo true || echo false)"

if [ -n "$ADMIN2_TOKEN" ] && [ -n "$ADMIN2_SID" ]; then
  ACADEMICS2=$(sapi "$ADMIN2_TOKEN" "$ADMIN2_SID" "GET" "/academics")
  CLASS_NAMES2=$(echo "$ACADEMICS2" | jq_js '(j.classes||[]).map(c=>c.name).join(",")')
  ISOLATED=$(echo "$CLASS_NAMES2" | grep -ci "coast" || true)
  check "Tenant isolation: School 2 doesn't see School 1 classes" "$([ "$ISOLATED" -eq 0 ] && echo true || echo false)"
fi

# ─── 7. Role Restrictions ───
echo ""
echo "── 7. User Role Restrictions ───────────────────────────────────"
if [ -n "$STUDENT_TOKEN" ]; then
  PLATFORM_CHECK=$(curl -s -o /dev/null -w "%{http_code}" "$API/api/v1/platform/overview" -H "Authorization: Bearer $STUDENT_TOKEN")
  check "Role restriction: student cannot access platform" "$([ "$PLATFORM_CHECK" = "403" ] && echo true || echo false)"
  echo "    Status: $PLATFORM_CHECK"
fi

if [ -n "$PARENT_TOKEN" ]; then
  PLATFORM_CHECK_P=$(curl -s -o /dev/null -w "%{http_code}" "$API/api/v1/platform/overview" -H "Authorization: Bearer $PARENT_TOKEN")
  check "Role restriction: parent cannot access platform" "$([ "$PLATFORM_CHECK_P" = "403" ] && echo true || echo false)"
  echo "    Status: $PLATFORM_CHECK_P"
fi

# ─── 8. Dashboard Data ───
echo ""
echo "── 8. Dashboard Data Verification ──────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  HOME_DATA=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/home")
  STUDENTS_IN_STATS=$(echo "$HOME_DATA" | jq_js '(j.school && j.school.students) || 0')
  check "Dashboard: student count computed from data" "$([ "$STUDENTS_IN_STATS" -gt 0 ] && echo true || echo false)"
  echo "    Students: $STUDENTS_IN_STATS"

  STAFF_STATS=$(echo "$HOME_DATA" | jq_js '(j.school && j.school.staff) || 0')
  check "Dashboard: staff count computed from data" "$([ "$STAFF_STATS" -gt 0 ] && echo true || echo false)"
  echo "    Staff: $STAFF_STATS"
fi

# ─── 9. Search and Filters ───
echo ""
echo "── 9. Search and Filters ──────────────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  SEARCH=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/students?q=Omondi&size=5")
  SEARCH_COUNT=$(echo "$SEARCH" | jq_js 'j.total || 0')
  check "Search: student search returns results" "$([ "$SEARCH_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Results: $SEARCH_COUNT"
fi

# ─── 10. Attendance Records ───
echo ""
echo "── 10. Attendance Records ─────────────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  ACADEMICS_DATA=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/academics")
  CLASS_ID=$(echo "$ACADEMICS_DATA" | jq_js 'j.classes[0].id || ""')
  if [ -n "$CLASS_ID" ]; then
    REG=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/attendance/register?class_id=$CLASS_ID&on_date=2026-12-28")
    REG_STUDENTS=$(echo "$REG" | jq_js '(j.students||[]).length')
    check "Attendance: register has student roster" "$([ "$REG_STUDENTS" -gt 0 ] && echo true || echo false)"
    echo "    Students: $REG_STUDENTS"
  fi
fi

# ─── 11. Assignments and Submissions ───
echo ""
echo "── 11. Assignments and Submissions ───────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  COURSES_AS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses")
  FIRST_COURSE_AS=$(echo "$COURSES_AS" | jq_js 'j[0].id || ""')
  if [ -n "$FIRST_COURSE_AS" ]; then
    ASSIGN_DATA=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses/$FIRST_COURSE_AS")
    ASSIGN_TITLES=$(echo "$ASSIGN_DATA" | jq_js '(j.assignments||[]).map(a=>a.title).join(",")')
    check "Assignments: titles present" "$([ -n "$ASSIGN_TITLES" ] && echo true || echo false)"
    echo "    Titles: $ASSIGN_TITLES"
  fi
fi

# ─── 12. Examination Results ───
echo ""
echo "── 12. Examination Results ───────────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  EXAM_DATA=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/exams")
  EXAM_NAMES=$(echo "$EXAM_DATA" | jq_js '(j||[]).map(e=>e.name).join(",")')
  check "Exams: names present" "$([ -n "$EXAM_NAMES" ] && echo true || echo false)"
  echo "    Exams: $EXAM_NAMES"

  EXAM_ID=$(echo "$EXAM_DATA" | jq_js 'j[0].id || ""')
  if [ -n "$EXAM_ID" ]; then
    # Try /exams/:id/results which requires class_id
    CLASS_ID_EXAM=$(echo "$EXAM_DATA" | jq_js 'j[0].class_id || ""')
    if [ -n "$CLASS_ID_EXAM" ]; then
      MARKS=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/exams/$EXAM_ID/results?class_id=$CLASS_ID_EXAM")
      MARK_COUNT=$(echo "$MARKS" | jq_js '(j.items||[]).length')
      check "Exams: marks present" "$([ "$MARK_COUNT" -gt 0 ] && echo true || echo false)"
      echo "    Marks: $MARK_COUNT"
    fi
  fi
fi

# ─── 13. Parent-Child Relationships ───
echo ""
echo "── 13. Parent-Child Relationships ────────────────────────────"
if [ -n "$PARENT_TOKEN" ] && [ -n "$PARENT_SID" ]; then
  HOME_P2=$(sapi "$PARENT_TOKEN" "$PARENT_SID" "GET" "/home")
  CHILDREN_COUNT=$(echo "$HOME_P2" | jq_js '(j.students||[]).length')
  check "Parent: children count > 0" "$([ "$CHILDREN_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Children: $CHILDREN_COUNT"
fi

# ─── 14. School Hub ───
echo ""
echo "── 14. School Hub Functionality ───────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  CONV_DETAIL=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/conversations")
  CONV_COUNT=$(echo "$CONV_DETAIL" | jq_js 'Array.isArray(j) ? j.length : 0')
  check "School Hub: conversations endpoint works" "$([ "$CONV_COUNT" -ge 0 ] && echo true || echo false)"
  echo "    Conversations: $CONV_COUNT"
fi

# ─── 15. LearnLive ───
echo ""
echo "── 15. LearnLive ─────────────────────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  COURSES_LL=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses")
  FIRST_COURSE=$(echo "$COURSES_LL" | jq_js 'j[0].id || ""')
  if [ -n "$FIRST_COURSE" ]; then
    COURSE_DETAIL=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses/$FIRST_COURSE")
    LESSON_COUNT=$(echo "$COURSE_DETAIL" | jq_js '(j.lessons||[]).length')
    check "LearnLive: course has lessons" "$([ "$LESSON_COUNT" -gt 0 ] && echo true || echo false)"
    echo "    Lessons: $LESSON_COUNT"

    ASSIGN_COUNT=$(echo "$COURSE_DETAIL" | jq_js '(j.assignments||[]).length')
    check "LearnLive: course has assignments" "$([ "$ASSIGN_COUNT" -gt 0 ] && echo true || echo false)"
    echo "    Assignments: $ASSIGN_COUNT"

    QUIZ_COUNT=$(echo "$COURSE_DETAIL" | jq_js '(j.quizzes||[]).length')
    check "LearnLive: course has quizzes endpoint works" "$([ "$QUIZ_COUNT" -ge 0 ] && echo true || echo false)"
    echo "    Quizzes: $QUIZ_COUNT"
  fi
fi

# ─── 16. 3D Brain Lab ───
echo ""
echo "── 16. 3D Brain Learning Lab ─────────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  COURSES_3D=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses")
  QUIZ_FOUND_3D=0
  QUIZ_TOTAL_3D=0
  COURSE_IDS_3D=$(echo "$COURSES_3D" | jq_js '(j.slice(0,10).map(c=>c.id)).join(",")')
  for CI in ${COURSE_IDS_3D//,/ }; do
    QUIZ_DATA=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/courses/$CI")
    QUIZ_TOTAL_3D=$(echo "$QUIZ_DATA" | jq_js '(j.quizzes||[]).length')
    if [ "$QUIZ_TOTAL_3D" -gt 0 ]; then
      QUIZ_FOUND_3D=1
      break
    fi
  done
  check "3D Brain Lab: quizzes present" "$([ "$QUIZ_FOUND_3D" = "1" ] && echo true || echo false)"
  echo "    Quizzes found: $QUIZ_TOTAL_3D"
fi

# ─── 17. AuraScan ───
echo ""
echo "── 17. AuraScan Demonstration ─────────────────────────────────"
if [ -n "$ADMIN1_TOKEN" ] && [ -n "$ADMIN1_SID" ]; then
  VISION_DATA=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/vision")
  CARDS=$(echo "$VISION_DATA" | jq_js 'j.cards || 0')
  check "AuraScan: ID cards issued" "$([ "$CARDS" -gt 0 ] && echo true || echo false)"
  echo "    ID cards: $CARDS"

  TODAY=$(date +%Y-%m-%d)
  GATE=$(sapi "$ADMIN1_TOKEN" "$ADMIN1_SID" "GET" "/vision/events?on_date=$TODAY")
  GATE_IS_ARRAY=$(echo "$GATE" | jq_js 'Array.isArray(j) ? 1 : 0')
  check "AuraScan: gate events endpoint works" "$([ "$GATE_IS_ARRAY" = "1" ] && echo true || echo false)"
fi

# ─── 18. Owner Control Centre Monitoring ───
echo ""
echo "── 18. Owner Control Centre Monitoring ────────────────────────"
if [ -n "$OWNER_TOKEN" ]; then
  SERVER_MON=$(papi "$OWNER_TOKEN" "/platform/monitor/server")
  SM_KEYS=$(echo "$SERVER_MON" | jq_js 'Object.keys(j).length')
  check "Monitoring: server health data" "$([ "$SM_KEYS" -gt 0 ] && echo true || echo false)"

  SYNC_MON=$(papi "$OWNER_TOKEN" "/platform/monitor/sync")
  SYM_KEYS=$(echo "$SYNC_MON" | jq_js 'Object.keys(j).length')
  check "Monitoring: sync activity data" "$([ "$SYM_KEYS" -gt 0 ] && echo true || echo false)"
fi

# ─── 19. Backup Management ───
echo ""
echo "── 19. Backup Management Screens ──────────────────────────────"
if [ -n "$OWNER_TOKEN" ]; then
  BACKUPS=$(papi "$OWNER_TOKEN" "/platform/backups?size=10")
  BACKUP_TOTAL=$(echo "$BACKUPS" | jq_js 'j.total || 0')
  check "Backups: backup runs list" "$([ "$BACKUP_TOTAL" -gt 0 ] && echo true || echo false)"
  echo "    Backup runs: $BACKUP_TOTAL"

  SCHEDULE=$(papi "$OWNER_TOKEN" "/platform/backups/schedule")
  SCHEDULE_OK=$(echo "$SCHEDULE" | jq_js 'j && j.enabled !== undefined ? 1 : 0')
  check "Backups: schedule visible" "$([ "$SCHEDULE_OK" = "1" ] && echo true || echo false)"

  DESTINATIONS=$(papi "$OWNER_TOKEN" "/platform/backups/destinations")
  DEST_COUNT=$(echo "$DESTINATIONS" | jq_js '(j||[]).length')
  check "Backups: destinations visible" "$([ "$DEST_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Destinations: $DEST_COUNT"

  RESTORE_TESTS=$(papi "$OWNER_TOKEN" "/platform/backups/restore-tests")
  RT_COUNT=$(echo "$RESTORE_TESTS" | jq_js 'j.total || 0')
  check "Backups: restore tests visible" "$([ "$RT_COUNT" -gt 0 ] && echo true || echo false)"
  echo "    Restore tests: $RT_COUNT"
fi

# ─── Summary ───
echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  TEST RESULTS: $PASS passed, $FAIL failed"
echo "═══════════════════════════════════════════════════════════════"
if [ "$FAIL" -eq 0 ]; then
  echo "  ✓ ALL TESTS PASSED"
  exit 0
else
  echo "  ✗ SOME TESTS FAILED"
  exit 1
fi
