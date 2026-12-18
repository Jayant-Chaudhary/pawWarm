import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import {
  CorsHttpMethod,
  HttpApi,
  HttpMethod,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3n from 'aws-cdk-lib/aws-s3-notifications';
import type { Construct } from 'constructs';

export class PawWarmStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const frontendOrigin =
      (this.node.tryGetContext('frontendOrigin') as string | undefined) ??
      process.env.FRONTEND_ORIGIN;

    const allowedOrigins = [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      ...(frontendOrigin ? [frontendOrigin] : []),
    ];

    const servicesDir = path.resolve(__dirname, '../../services/src/handlers');

    // -------------------------------------------------------------------------
    // DynamoDB Tables (PAY_PER_REQUEST, AWS-managed encryption)
    // -------------------------------------------------------------------------
    const requestsTable = new dynamodb.Table(this, 'RequestsTable', {
      tableName: 'PawWarmRequests',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    requestsTable.addGlobalSecondaryIndex({
      indexName: 'GSI1',
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
    });

    const assignmentsTable = new dynamodb.Table(this, 'AssignmentsTable', {
      tableName: 'PawWarmAssignments',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    assignmentsTable.addGlobalSecondaryIndex({
      indexName: 'GSI2',
      partitionKey: { name: 'GSI2PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI2SK', type: dynamodb.AttributeType.STRING },
    });

    const chatTable = new dynamodb.Table(this, 'ChatMessagesTable', {
      tableName: 'PawWarmChatMessages',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      timeToLiveAttribute: 'expiresAt',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const usersPublicTable = new dynamodb.Table(this, 'UsersPublicTable', {
      tableName: 'PawWarmUsersPublic',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // -------------------------------------------------------------------------
    // Amazon S3 Private Media Bucket (quarantine/ -> sanitizer -> clean/)
    // -------------------------------------------------------------------------
    const mediaBucket = new s3.Bucket(this, 'MediaBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
          allowedOrigins,
          allowedHeaders: ['*'],
          maxAge: 300,
        },
      ],
      lifecycleRules: [
        {
          id: 'ExpireQuarantineAfterOneDay',
          prefix: 'quarantine/',
          expiration: cdk.Duration.days(1),
          enabled: true,
        },
      ],
    });

    // -------------------------------------------------------------------------
    // Amazon Cognito User Pool, Groups & SPA Client
    // -------------------------------------------------------------------------
    const postConfirmFn = new NodejsFunction(this, 'CognitoPostConfirmFn', {
      entry: path.join(servicesDir, 'cognitoPostConfirm.ts'),
      handler: 'postConfirmationHandler',
      runtime: lambda.Runtime.NODEJS_20_X,
      architecture: lambda.Architecture.X86_64,
      environment: {
        USERS_PUBLIC_TABLE: usersPublicTable.tableName,
      },
      logRetention: logs.RetentionDays.TWO_WEEKS,
    });
    usersPublicTable.grantReadWriteData(postConfirmFn);

    const userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: 'pawwarm-users',
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: {
        givenName: { required: true, mutable: true },
      },
      customAttributes: {
        verified_volunteer: new cognito.StringAttribute({ mutable: true }),
        requested_role: new cognito.StringAttribute({ mutable: true }),
      },
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      lambdaTriggers: {
        postConfirmation: postConfirmFn,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // Grant post-confirmation trigger scoped access to assign REQUESTER/VOLUNTEER group
    postConfirmFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:AdminAddUserToGroup',
          'cognito-idp:AdminUpdateUserAttributes',
        ],
        resources: [
          cdk.Stack.of(this).formatArn({
            service: 'cognito-idp',
            resource: 'userpool',
            resourceName: '*',
          }),
        ],
      }),
    );

    new cognito.CfnUserPoolGroup(this, 'RequesterGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'REQUESTER',
      description: 'Users reporting stray dogs in need',
    });
    new cognito.CfnUserPoolGroup(this, 'VolunteerGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'VOLUNTEER',
      description: 'Responders accepting and completing rescue cases',
    });
    new cognito.CfnUserPoolGroup(this, 'AdminGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'ADMIN',
      description: 'PawWarm administrators reviewing flagged cases and verifying volunteers',
    });

    const userPoolClient = userPool.addClient('WebClient', {
      userPoolClientName: 'pawwarm-web-spa',
      generateSecret: false,
      authFlows: {
        userSrp: true,
        userPassword: true,
      },
      readAttributes: new cognito.ClientAttributes()
        .withStandardAttributes({ email: true, givenName: true })
        .withCustomAttributes('verified_volunteer', 'requested_role'),
      writeAttributes: new cognito.ClientAttributes()
        .withStandardAttributes({ email: true, givenName: true })
        .withCustomAttributes('requested_role'),
    });

    // -------------------------------------------------------------------------
    // Lambda Helpers & Handlers
    // -------------------------------------------------------------------------
    const sharedEnv = {
      REQUESTS_TABLE: requestsTable.tableName,
      ASSIGNMENTS_TABLE: assignmentsTable.tableName,
      CHAT_TABLE: chatTable.tableName,
      USERS_PUBLIC_TABLE: usersPublicTable.tableName,
      MEDIA_BUCKET: mediaBucket.bucketName,
      USER_POOL_ID: userPool.userPoolId,
    };

    const makeFn = (
      fnId: string,
      file: string,
      handler: string,
      extra?: Partial<cdk.aws_lambda_nodejs.NodejsFunctionProps>,
    ) =>
      new NodejsFunction(this, fnId, {
        entry: path.join(servicesDir, file),
        handler,
        runtime: lambda.Runtime.NODEJS_20_X,
        architecture: lambda.Architecture.X86_64,
        timeout: cdk.Duration.seconds(15),
        memorySize: 256,
        environment: sharedEnv,
        logRetention: logs.RetentionDays.ONE_MONTH,
        ...extra,
      });

    // Sanitizer Lambda (sharp strips EXIF/GPS metadata from quarantine/ -> clean/)
    const skipDockerSharp = process.env.CDK_SKIP_DOCKER === '1';
    const sanitizerFn = makeFn('SanitizerFn', 'sanitizer.ts', 'sanitizerHandler', {
      memorySize: 1024,
      timeout: cdk.Duration.seconds(30),
      bundling: skipDockerSharp
        ? { minify: true, externalModules: ['sharp'] }
        : { minify: true, nodeModules: ['sharp'] },
    });

    mediaBucket.grantRead(sanitizerFn, 'quarantine/*');
    mediaBucket.grantDelete(sanitizerFn, 'quarantine/*');
    mediaBucket.grantPut(sanitizerFn, 'clean/*');
    mediaBucket.addEventNotification(
      s3.EventType.OBJECT_CREATED,
      new s3n.LambdaDestination(sanitizerFn),
      { prefix: 'quarantine/' },
    );

    const mediaUploadUrlFn = makeFn('MediaUploadUrlFn', 'media.ts', 'uploadUrlHandler');
    mediaBucket.grantPut(mediaUploadUrlFn, 'quarantine/*');

    const createRequestFn = makeFn('CreateRequestFn', 'requests.ts', 'createRequestHandler');
    requestsTable.grantReadWriteData(createRequestFn);
    mediaBucket.grantRead(createRequestFn, 'clean/*');

    const listRequestsFn = makeFn('ListRequestsFn', 'requests.ts', 'listRequestsHandler');
    requestsTable.grantReadData(listRequestsFn);
    assignmentsTable.grantReadData(listRequestsFn);
    mediaBucket.grantRead(listRequestsFn, 'clean/*');

    const getRequestFn = makeFn('GetRequestFn', 'requests.ts', 'getRequestHandler');
    requestsTable.grantReadData(getRequestFn);
    mediaBucket.grantRead(getRequestFn, 'clean/*');

    const acceptRequestFn = makeFn('AcceptRequestFn', 'assignments.ts', 'acceptRequestHandler');
    requestsTable.grantReadWriteData(acceptRequestFn);
    assignmentsTable.grantReadWriteData(acceptRequestFn);

    const getConsentFn = makeFn('GetConsentFn', 'assignments.ts', 'getConsentHandler');
    assignmentsTable.grantReadData(getConsentFn);

    const updateConsentFn = makeFn('UpdateConsentFn', 'assignments.ts', 'updateConsentHandler');
    assignmentsTable.grantReadWriteData(updateConsentFn);

    const completeCaseFn = makeFn('CompleteCaseFn', 'assignments.ts', 'completeCaseHandler');
    requestsTable.grantReadWriteData(completeCaseFn);
    assignmentsTable.grantReadWriteData(completeCaseFn);
    chatTable.grantReadWriteData(completeCaseFn);
    usersPublicTable.grantReadWriteData(completeCaseFn);
    mediaBucket.grantRead(completeCaseFn, 'clean/*');

    const leaveEarlyFn = makeFn('LeaveEarlyFn', 'assignments.ts', 'leaveEarlyHandler');
    requestsTable.grantReadWriteData(leaveEarlyFn);
    assignmentsTable.grantReadWriteData(leaveEarlyFn);
    chatTable.grantReadWriteData(leaveEarlyFn);

    const getChatFn = makeFn('GetChatFn', 'chat.ts', 'getChatHandler');
    requestsTable.grantReadData(getChatFn);
    chatTable.grantReadData(getChatFn);

    const postChatFn = makeFn('PostChatFn', 'chat.ts', 'postChatHandler');
    requestsTable.grantReadData(postChatFn);
    chatTable.grantReadWriteData(postChatFn);

    const issueQrFn = makeFn('IssueQrFn', 'qr.ts', 'issueQrHandler');
    requestsTable.grantReadData(issueQrFn);
    assignmentsTable.grantReadWriteData(issueQrFn);

    const verifyQrFn = makeFn('VerifyQrFn', 'qr.ts', 'verifyQrHandler');
    requestsTable.grantReadWriteData(verifyQrFn);
    assignmentsTable.grantReadWriteData(verifyQrFn);

    const reportCaseFn = makeFn('ReportCaseFn', 'report.ts', 'reportCaseHandler');
    requestsTable.grantReadWriteData(reportCaseFn);
    chatTable.grantReadWriteData(reportCaseFn);

    const adminListCasesFn = makeFn('AdminListCasesFn', 'admin.ts', 'adminListCasesHandler');
    requestsTable.grantReadData(adminListCasesFn);
    usersPublicTable.grantReadData(adminListCasesFn);
    mediaBucket.grantRead(adminListCasesFn, 'clean/*');

    const adminVerifyVolunteerFn = makeFn(
      'AdminVerifyVolunteerFn',
      'admin.ts',
      'adminVerifyVolunteerHandler',
    );
    usersPublicTable.grantReadWriteData(adminVerifyVolunteerFn);
    adminVerifyVolunteerFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:AdminGetUser',
          'cognito-idp:AdminUpdateUserAttributes',
        ],
        resources: [userPool.userPoolArn],
      }),
    );

    const adminResolveCaseFn = makeFn(
      'AdminResolveCaseFn',
      'admin.ts',
      'adminResolveCaseHandler',
    );
    requestsTable.grantReadWriteData(adminResolveCaseFn);
    chatTable.grantReadWriteData(adminResolveCaseFn);

    const listVolunteersFn = makeFn(
      'ListVolunteersFn',
      'volunteers.ts',
      'listPublicVolunteersHandler',
    );
    usersPublicTable.grantReadData(listVolunteersFn);
    mediaBucket.grantRead(listVolunteersFn, 'clean/shelter/*');

    const getVolunteerFn = makeFn(
      'GetVolunteerFn',
      'volunteers.ts',
      'getPublicVolunteerHandler',
    );
    usersPublicTable.grantReadData(getVolunteerFn);
    mediaBucket.grantRead(getVolunteerFn, 'clean/shelter/*');

    const voteVolunteerFn = makeFn(
      'VoteVolunteerFn',
      'volunteers.ts',
      'voteVolunteerHandler',
    );
    usersPublicTable.grantReadWriteData(voteVolunteerFn);

    // -------------------------------------------------------------------------
    // Amazon API Gateway (HTTP API) with Cognito JWT Authorizer
    // -------------------------------------------------------------------------
    const jwtAuthorizer = new HttpJwtAuthorizer(
      'CognitoJwtAuthorizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
      {
        jwtAudience: [userPoolClient.userPoolClientId],
      },
    );

    const httpApi = new HttpApi(this, 'PawWarmHttpApi', {
      apiName: 'pawwarm-http-api',
      corsPreflight: {
        allowOrigins: allowedOrigins,
        allowMethods: [
          CorsHttpMethod.GET,
          CorsHttpMethod.POST,
          CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Authorization', 'Content-Type'],
        maxAge: cdk.Duration.hours(1),
      },
    });

    const addProtectedRoute = (
      routePath: string,
      method: HttpMethod,
      fn: lambda.IFunction,
      integrationId: string,
    ) => {
      httpApi.addRoutes({
        path: routePath,
        methods: [method],
        integration: new HttpLambdaIntegration(integrationId, fn),
        authorizer: jwtAuthorizer,
      });
    };

    addProtectedRoute('/media/upload-url', HttpMethod.POST, mediaUploadUrlFn, 'MediaUploadUrlInt');
    addProtectedRoute('/requests', HttpMethod.POST, createRequestFn, 'CreateRequestInt');
    addProtectedRoute('/requests', HttpMethod.GET, listRequestsFn, 'ListRequestsInt');
    addProtectedRoute('/requests/{id}', HttpMethod.GET, getRequestFn, 'GetRequestInt');
    addProtectedRoute('/requests/{id}/accept', HttpMethod.POST, acceptRequestFn, 'AcceptRequestInt');
    addProtectedRoute('/requests/{id}/consent', HttpMethod.GET, getConsentFn, 'GetConsentInt');
    addProtectedRoute('/requests/{id}/consent', HttpMethod.POST, updateConsentFn, 'UpdateConsentInt');
    addProtectedRoute('/requests/{id}/complete', HttpMethod.POST, completeCaseFn, 'CompleteCaseInt');
    addProtectedRoute('/requests/{id}/leave', HttpMethod.POST, leaveEarlyFn, 'LeaveEarlyInt');
    addProtectedRoute('/requests/{id}/chat', HttpMethod.GET, getChatFn, 'GetChatInt');
    addProtectedRoute('/requests/{id}/chat', HttpMethod.POST, postChatFn, 'PostChatInt');
    addProtectedRoute('/requests/{id}/qr/issue', HttpMethod.POST, issueQrFn, 'IssueQrInt');
    addProtectedRoute('/requests/{id}/qr/verify', HttpMethod.POST, verifyQrFn, 'VerifyQrInt');
    addProtectedRoute('/requests/{id}/report', HttpMethod.POST, reportCaseFn, 'ReportCaseInt');

    addProtectedRoute('/admin/cases', HttpMethod.GET, adminListCasesFn, 'AdminListCasesInt');
    addProtectedRoute(
      '/admin/volunteers/{sub}/verify',
      HttpMethod.POST,
      adminVerifyVolunteerFn,
      'AdminVerifyVolunteerInt',
    );
    addProtectedRoute(
      '/admin/cases/{id}/resolve',
      HttpMethod.POST,
      adminResolveCaseFn,
      'AdminResolveCaseInt',
    );

    // Public proof routes (zero PII)
    httpApi.addRoutes({
      path: '/volunteers',
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration('ListVolunteersInt', listVolunteersFn),
    });
    httpApi.addRoutes({
      path: '/volunteers/{sub}',
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration('GetVolunteerInt', getVolunteerFn),
    });
    httpApi.addRoutes({
      path: '/volunteers/{sub}/vote',
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration('VoteVolunteerInt', voteVolunteerFn),
    });

    // -------------------------------------------------------------------------
    // Stack Outputs -> apps/web/src/aws-exports.json
    // -------------------------------------------------------------------------
    new cdk.CfnOutput(this, 'Region', { value: this.region });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: userPoolClient.userPoolClientId,
    });
    new cdk.CfnOutput(this, 'ApiUrl', { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'MediaBucketName', { value: mediaBucket.bucketName });
  }
}
