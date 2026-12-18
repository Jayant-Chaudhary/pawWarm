# PawWarm — Privacy-First Winter Stray Dog Rescue

PawWarm connects people who spot stray dogs in need with rescue volunteers while keeping surnames, phone numbers, and exact street coordinates protected by default.

## Monorepo Layout

- `.antigravity/rules.md`: Engineering, privacy, media, concurrency, and visual invariants
- `infra/`: AWS CDK (TypeScript) stack for Cognito, private S3 + lifecycle + trigger, DynamoDB tables/GSIs/TTL, HTTP API Gateway, and CloudWatch audit logging
- `services/`: Node.js TypeScript Lambda handlers (`media`, `sanitizer`, `requests`, `assignments`, `chat`, `qr`, `report`, `admin`, `volunteers`) and unit/integration tests
- `apps/web/`: React + Vite + Tailwind CSS + Leaflet + QR SPA (`390x844` mobile + `1440x900` desktop)

## Local Verification (No AWS Credentials Required)

```bash
npm test                                  # Run backend unit/integration tests (including sharp EXIF/GPS strip)
npm run build --workspace=services        # Type-check backend handlers
npm run build --workspace=infra           # Type-check CDK infrastructure
CDK_SKIP_DOCKER=1 npm run synth           # Synthesize CloudFormation template without Docker
npm run build --workspace=apps/web        # Build React SPA
```

## AWS Deployment & Setup

1. Verify AWS credentials and region:
   ```bash
   aws sts get-caller-identity
   ```
2. Bootstrap CDK (first time in account/region):
   ```bash
   npx cdk bootstrap --workspace=infra
   ```
3. Deploy all AWS services (Docker running for Linux `sharp` Lambda bundling) and export outputs to the frontend:
   ```bash
   npm run deploy
   ```
   This writes `apps/web/src/aws-exports.json` with `Region`, `UserPoolId`, `UserPoolClientId`, `ApiUrl`, and `MediaBucketName`.

## Cognito Test User & Group Commands

Replace `<USER_POOL_ID>` with the deployed `UserPoolId` from `apps/web/src/aws-exports.json`:

```bash
# 1. Create & confirm a test Admin user
aws cognito-idp admin-create-user \
  --user-pool-id <USER_POOL_ID> \
  --username admin@pawwarm.local \
  --user-attributes Name=email,Value=admin@pawwarm.local Name=email_verified,Value=true Name=given_name,Value=Kavita \
  --temporary-password 'TempPassword1!'

aws cognito-idp admin-set-user-password \
  --user-pool-id <USER_POOL_ID> \
  --username admin@pawwarm.local \
  --password 'PawWarmAdmin1!' \
  --permanent

aws cognito-idp admin-add-user-to-group \
  --user-pool-id <USER_POOL_ID> \
  --username admin@pawwarm.local \
  --group-name ADMIN

# 2. Create & verify a test Volunteer user
aws cognito-idp admin-create-user \
  --user-pool-id <USER_POOL_ID> \
  --username volunteer@pawwarm.local \
  --user-attributes Name=email,Value=volunteer@pawwarm.local Name=email_verified,Value=true Name=given_name,Value=Rohan Name=custom:verified_volunteer,Value=true \
  --temporary-password 'TempPassword1!'

aws cognito-idp admin-set-user-password \
  --user-pool-id <USER_POOL_ID> \
  --username volunteer@pawwarm.local \
  --password 'PawWarmVol1!' \
  --permanent

aws cognito-idp admin-add-user-to-group \
  --user-pool-id <USER_POOL_ID> \
  --username volunteer@pawwarm.local \
  --group-name VOLUNTEER
```
