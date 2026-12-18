# PawWarm Antigravity Engineering Rules

## Scope & Priorities
- Keep v1 focused on stray-dog coordination: 3-role entry, explicit map pin, EXIF-stripped S3 photos, first-name chat, QR handover, 24h chat TTL + report hold, shelter proof, and public volunteer page.
- Prefer working, end-to-end vertical slices over speculative complexity.
- Do not introduce custom client-side E2EE key-escrow or unverified crypto flows unless explicitly requested as a separate task.

## Visual, Navigation & Responsive Rules
- Preserve the warm winter palette: `#FAF6F0` background, `#FFFDF9` cards, `#E8DFD3` borders, `#2B211B` primary ink, `#6B5B51` secondary ink, `#C86D3B` terracotta actions, `#3B6E5C` verified/QR states.
- Keep navigation minimal: one top header with brand mark, Volunteers link, and Sign in/Role action—no ad banners, sidebars, or dense footers.
- Support both mobile (`< lg`, stacked + sticky action bar) and desktop (`lg:`, split map + drawer) with touch-friendly `min-h-11` controls.

## Identity & Privacy Invariants
- Never return surnames, emails, or raw phone numbers in `GET /requests` or public endpoints.
- Display first names (`given_name`) only in active coordination chats.
- Never return a counterparty's phone number from consent/assignment endpoints unless `qrVerifiedAt` is set (when `handoverEnabled` is true) AND explicit consent is enabled.
- Gate exact coordinates (`lat`/`lng`) behind verified volunteer status or active assignment; return coarse/approximate location otherwise.

## Media & Storage Invariants
- All S3 buckets must enforce `BlockPublicAccess.BLOCK_ALL` and server-side encryption.
- Never return pre-signed `GET` URLs for `quarantine/` objects to clients.
- Every uploaded image must pass through the EXIF/GPS-stripping sanitizer into `clean/` before being shown to volunteers or the public.

## Concurrency, State & Retention Rules
- Always derive caller identity (`sub`), first name, and roles (`cognito:groups`) from verified API Gateway JWT claims—never from request bodies.
- Use DynamoDB conditional writes for `accept` (prevent double-assignment) and `qr/verify` (single-use, non-expired token).
- On `complete` or `LEFT_EARLY`, set chat `expiresAt = now + 86400` (epoch seconds).
- On `report`, set status to `FLAGGED`, `REMOVE expiresAt` on chat messages so TTL cannot delete evidence, and emit a structured CloudWatch audit log.

## Code & Review Standards
- Use least-privilege IAM grants in CDK (`grantRead`, `grantWrite`, `grantReadWrite` scoped to specific resources).
- Validate inputs and return explicit HTTP status codes (`400`, `401`, `403`, `404`, `409`).
- Summarize IAM, auth, S3, DynamoDB, and responsive UI diffs clearly after edits.
