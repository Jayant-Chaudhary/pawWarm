#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { PawWarmStack } from '../lib/pawwarm-stack';

const app = new cdk.App();

new PawWarmStack(app, 'PawWarmStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1',
  },
});
