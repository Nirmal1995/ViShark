#!/usr/bin/env bash
# Phase 7a end to end, through the API, the way the web app will use it
# (ADR-049). Run it on the dev server, where invitation emails land in
# Mailpit:
#
#   scripts/dev/course-demo.sh admin@example.com ./clip.mp4
#
# 1. The administrator signs in, invites a teacher and two students, and
#    each invitation is accepted with the link from its email (Mailpit API).
# 2. The administrator creates a course, assigns the teacher and enrols one
#    student.
# 3. The teacher adds a lesson, uploads the clip straight to storage, waits
#    for the worker to make it READY, and publishes it.
# 4. The enrolled student sees the course and gets an HLS playback URL; the
#    other student sees no course and gets 404 for the lesson.
#
# Demo accounts get random passwords that are never printed or stored; they
# stay in the database (deactivate them under /admin/users if you like).
#
# Environment (defaults suit a shell on the dev server):
#   API      http://localhost:4000/api/v1
#   ORIGIN   http://localhost:4000      must be a trusted origin (CSRF check)
#   MAILPIT  http://127.0.0.1:8025      Mailpit's HTTP API
#   PROCESSING_WAIT_SECONDS  900        how long to wait for the worker
set -euo pipefail

API="${API:-http://localhost:4000/api/v1}"
ORIGIN="${ORIGIN:-http://localhost:4000}"
MAILPIT="${MAILPIT:-http://127.0.0.1:8025}"
FORWARDED_PROTO="${FORWARDED_PROTO-https}"
PROCESSING_WAIT_SECONDS="${PROCESSING_WAIT_SECONDS:-900}"
ADMIN_EMAIL="${1:?usage: $0 <admin-email> <video-file>}"
FILE="${2:?usage: $0 <admin-email> <video-file>}"
[[ -f "$FILE" ]] || { echo "no such file: $FILE" >&2; exit 1; }
case "${FILE,,}" in
  *.mp4 | *.m4v) MIME=video/mp4 ;;
  *.mov) MIME=video/quicktime ;;
  *.webm) MIME=video/webm ;;
  *) echo "unsupported file type (mp4, mov, webm)" >&2; exit 1 ;;
esac
SIZE=$(stat -c %s "$FILE")

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
STAMP=$(date -u +%Y%m%d%H%M%S)
declare -A CSRF=()

field() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
step() { printf '\n== %s\n' "$*"; }

api() { # api WHO METHOD PATH [JSON-BODY-ON-STDIN]
  # One cookie jar per person. Cookies are handled by hand: the session cookie
  # is Secure, and curl will not send it back over plain http, even to localhost.
  local who=$1 method=$2 path=$3 out cookie
  local args=(-sS -X "$method" -D "$WORK/headers" -H "Origin: $ORIGIN" -H 'Content-Type: application/json')
  [[ -s "$WORK/cookie.$who" ]] && args+=(-H "Cookie: $(<"$WORK/cookie.$who")")
  [[ -n "${CSRF[$who]:-}" ]] && args+=(-H "X-CSRF-Token: ${CSRF[$who]}")
  [[ -n "$FORWARDED_PROTO" ]] && args+=(-H "X-Forwarded-Proto: $FORWARDED_PROTO")
  [[ "$method" != GET && "$method" != DELETE ]] && args+=(--data-binary @-)
  out=$(curl "${args[@]}" -w '\n%{http_code}' "$API$path")
  cookie=$(tr -d '\r' <"$WORK/headers" | awk 'tolower($1) == "set-cookie:" { print $2 }' | sed 's/;.*//' | tail -n1)
  [[ -n "$cookie" ]] && printf '%s' "$cookie" >"$WORK/cookie.$who"
  printf '%s\n' "$out"
}

check() { # check EXPECTED-STATUS RESPONSE  -> prints the body
  local status body
  status=$(tail -n1 <<<"$2")
  body=$(sed '$d' <<<"$2")
  if [[ "$status" != "$1" ]]; then
    echo "expected HTTP $1, got $status: $body" >&2
    exit 1
  fi
  printf '%s' "$body"
}

json_credentials() { # reads "email\npassword" on stdin, never from argv
  python3 -c 'import json,sys; e,p=sys.stdin.read().split("\n",1); print(json.dumps({"email":e,"password":p}))'
}

sign_in() { # sign_in WHO EMAIL PASSWORD
  local body
  body=$(printf '%s\n%s' "$2" "$3" | json_credentials | api "$1" POST /auth/login)
  body=$(check 200 "$body")
  if [[ $(field 'd["data"]["mfaRequired"]' <<<"$body") == True ]]; then
    read -rsp "Two-factor code for $2: " CODE
    echo
    body=$(printf '{"code":"%s"}' "$CODE" | api "$1" POST /auth/mfa/verify)
    body=$(check 200 "$body")
  fi
  CSRF[$1]=$(field 'd["data"]["csrfToken"]' <<<"$body")
}

invitation_token() { # invitation_token EMAIL -> the token from the newest invitation email
  local deadline=$((SECONDS + 30)) id token
  while ((SECONDS < deadline)); do
    id=$(curl -sS "$MAILPIT/api/v1/messages?limit=50" | python3 -c '
import json,sys
to=sys.argv[1]
for m in json.load(sys.stdin).get("messages", []):
    if any(a.get("Address","").lower()==to for a in m.get("To") or []) and "invited" in m.get("Subject",""):
        print(m["ID"]); break' "$1")
    if [[ -n "$id" ]]; then
      token=$(curl -sS "$MAILPIT/api/v1/message/$id" | field 'd["Text"]' | grep -o '#token=[A-Za-z0-9_-]\{43\}' | head -n1 | cut -d= -f2)
      [[ -n "$token" ]] && { printf '%s' "$token"; return; }
    fi
    sleep 2
  done
  echo "no invitation email for $1 in Mailpit ($MAILPIT)" >&2
  exit 1
}

invite_and_accept() { # invite_and_accept EMAIL NAME ROLE -> prints the new user id; sets PW_<role>
  local email=$1 name=$2 role=$3 created id token password accepted
  created=$(printf '{"email":"%s","displayName":"%s","role":"%s"}' "$email" "$name" "$role" | api admin POST /admin/users)
  created=$(check 201 "$created")
  id=$(field 'd["data"]["id"]' <<<"$created")
  token=$(invitation_token "$email")
  password=$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')
  accepted=$(printf '%s\n%s' "$token" "$password" |
    python3 -c 'import json,sys; t,p=sys.stdin.read().split("\n",1); print(json.dumps({"token":t,"password":p}))' |
    api anonymous POST /auth/accept-invitation)
  check 200 "$accepted" >/dev/null
  printf '%s' "$password" >"$WORK/password.$id"
  printf '%s' "$id"
}

step "1. administrator invites a teacher and two students"
read -rsp "Password for $ADMIN_EMAIL: " ADMIN_PASSWORD
echo
sign_in admin "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
unset ADMIN_PASSWORD
echo "signed in as $ADMIN_EMAIL"
TEACHER_EMAIL="demo-teacher-$STAMP@streamhub.test"
STUDENT_EMAIL="demo-student-$STAMP@streamhub.test"
OUTSIDER_EMAIL="demo-outsider-$STAMP@streamhub.test"
TEACHER_ID=$(invite_and_accept "$TEACHER_EMAIL" "Demo Teacher" TEACHER)
STUDENT_ID=$(invite_and_accept "$STUDENT_EMAIL" "Demo Student" STUDENT)
OUTSIDER_ID=$(invite_and_accept "$OUTSIDER_EMAIL" "Demo Outsider" STUDENT)
echo "invited and accepted: $TEACHER_EMAIL (teacher), $STUDENT_EMAIL, $OUTSIDER_EMAIL (students)"

step "2. administrator creates a course, assigns the teacher, enrols one student"
course=$(printf '{"title":"Demo course %s","level":"HIGHER"}' "$STAMP" | api admin POST /courses)
COURSE_ID=$(check 201 "$course" | field 'd["data"]["id"]')
check 200 "$(printf '{"teacherIds":["%s"]}' "$TEACHER_ID" | api admin PUT "/courses/$COURSE_ID/teachers")" >/dev/null
enrolled=$(printf '{"userIds":["%s"]}' "$STUDENT_ID" | api admin POST "/courses/$COURSE_ID/enrolments")
echo "course $COURSE_ID: teacher assigned, $(check 200 "$enrolled" | field 'd["data"]["added"]') student enrolled"

step "3. teacher adds a lesson, uploads the clip and publishes it"
sign_in teacher "$TEACHER_EMAIL" "$(<"$WORK/password.$TEACHER_ID")"
lesson=$(printf '{"title":"Lesson 1 (%s)"}' "$STAMP" | api teacher POST "/courses/$COURSE_ID/lessons")
LESSON_ID=$(check 201 "$lesson" | field 'd["data"]["id"]')
echo "lesson $LESSON_ID created (draft)"

session=$(printf '{"sizeBytes":%s,"mimeType":"%s"}' "$SIZE" "$MIME" | api teacher POST "/admin/videos/$LESSON_ID/upload")
session=$(check 201 "$session")
PART_SIZE=$(field 'd["data"]["partSizeBytes"]' <<<"$session")
field '"\n".join(str(p["partNumber"]) + " " + p["url"] for p in d["data"]["parts"])' <<<"$session" >"$WORK/parts"
: >"$WORK/etags"
while read -r number url; do
  dd if="$FILE" of="$WORK/part" bs="$PART_SIZE" skip=$((number - 1)) count=1 status=none
  etag=$(curl -sS -f -X PUT --upload-file "$WORK/part" -D - -o /dev/null "$url" |
    tr -d '\r' | awk -F': ' 'tolower($1)=="etag"{print $2}')
  [[ -n "$etag" ]] || { echo "part $number: no ETag in the response" >&2; exit 1; }
  echo "$number $etag" >>"$WORK/etags"
done <"$WORK/parts"
parts=$(python3 -c '
import json,sys
print(json.dumps({"parts":[{"partNumber":int(n),"etag":e} for n,e in (l.split(" ",1) for l in open(sys.argv[1]).read().split("\n") if l)]}))' "$WORK/etags")
check 200 "$(api teacher POST "/admin/videos/$LESSON_ID/upload/complete" <<<"$parts")" >/dev/null
echo "uploaded and verified; waiting for the worker (up to ${PROCESSING_WAIT_SECONDS}s)"

deadline=$((SECONDS + PROCESSING_WAIT_SECONDS))
while :; do
  video=$(check 200 "$(api teacher GET "/videos/$LESSON_ID")")
  status=$(field 'd["data"]["processingStatus"]' <<<"$video")
  [[ "$status" == READY ]] && break
  if [[ "$status" == FAILED ]]; then
    echo "processing failed: $(field 'd["data"]["failureReason"]' <<<"$video")" >&2
    exit 1
  fi
  ((SECONDS < deadline)) || { echo "still $status after ${PROCESSING_WAIT_SECONDS}s" >&2; exit 1; }
  sleep 10
done
check 200 "$(api teacher POST "/videos/$LESSON_ID/publish" <<<'{}')" >/dev/null
echo "processed (READY) and published by the teacher"

step "4. the enrolled student watches; the other student sees nothing"
sign_in student "$STUDENT_EMAIL" "$(<"$WORK/password.$STUDENT_ID")"
courses=$(check 200 "$(api student GET /courses)")
echo "student's courses: $(field '", ".join(c["title"] for c in d["data"])' <<<"$courses")"
page=$(check 200 "$(api student GET "/courses/$COURSE_ID")")
echo "lessons visible to the student: $(field 'len(d["data"]["lessons"])' <<<"$page")"
playback=$(check 200 "$(api student GET "/videos/$LESSON_ID/playback")")
echo "playback: kind $(field 'd["data"]["kind"]' <<<"$playback"), preview $(field 'd["data"]["preview"]' <<<"$playback")"

sign_in outsider "$OUTSIDER_EMAIL" "$(<"$WORK/password.$OUTSIDER_ID")"
echo "other student's courses: $(check 200 "$(api outsider GET /courses)" | field 'len(d["data"])')"
check 404 "$(api outsider GET "/videos/$LESSON_ID/playback")" >/dev/null
echo "other student's playback of the lesson: 404, as expected"

step "done: Phase 7a works end to end"
