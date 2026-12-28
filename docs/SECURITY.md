# Security

## Keeping schools apart

- Every table holding school data has row-level security in PostgreSQL, forced even for the table owner. The server says which school and person it is acting for at the start of each transaction; without that, queries return nothing or fail.
- The server's login owns no tables and cannot switch these rules off. Sign-in data sits in a separate schema with its own login. The running server is never given the owner or administrator passwords.
- Links between tables include the school, so a record cannot point at another school's record.
- The tests try to cross between schools, and check that every school table has these rules.

## Within a school

- Roles grant permissions, and narrower rules apply on top: teachers see their own classes, parents their own children, students themselves. Office, library, transport and finance staff can look any student up, but not open their results, attendance, behaviour or documents. Nobody can grant more than they hold.
- Safeguarding cases are visible only to people given that permission. Opening a case, a health record or an oversight view of messages is written to the audit log.
- The audit log cannot be edited or deleted by the server.
- Published marks are frozen. Payments and invoices are voided with a reason, never deleted.

## Sign-in

- Passwords are hashed with Argon2id. Ten failures lock the account for 15 minutes.
- Two-step sign-in works with any authenticator app. A school can require it for staff.
- Browsers use an HTTP-only cookie. Phone and desktop apps keep the session in the system keychain.

## Encryption

AES-256-GCM protects uploaded files, health records, safeguarding notes, national ID numbers and two-step secrets before they reach the database or disk. Offline copies in the browser are encrypted, expire after 72 hours and are erased at sign-out. Only the home page, timetable, courses and lessons, notices, events and registers are kept: never health, safeguarding, messages or finance pages (the home page does show a parent's balance).

This protects a stolen disk or database copy. It does not protect against someone who controls the running server, because the server holds the key.

**Changing the data key:** put the old one in `DATA_ENCRYPTION_KEY_PREVIOUS` and a new one in `DATA_ENCRYPTION_KEY`. New data uses the new key and old data stays readable. There is no tool yet to re-encrypt old data, so keep the old key.

## Cameras and face recognition

Scanning reads a signed random code from the ID card. The picture is processed on the device and never sent. Face recognition is not included, and the database refuses to switch it on for a school without a recorded validation study.

## Your part

- Follow your data protection law. In Kenya that is the Data Protection Act 2019: check whether you must register with the Data Protection Commissioner, and note its rules on children's data and consent. Get legal advice.
- Require two-step sign-in for staff (School settings).
- Keep the operating system and Docker images updated, and make [backups](BACKUPS.md).
- Have someone independent test the installation before large numbers of real records go in. An AI-assisted static review was completed on 2026-12-28 and its 8 findings were fixed; a certified human penetration test has not yet been done.

## Reporting a problem

Tell the repository owner privately. Do not open a public issue.
