import {
  Annotations,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as cloudwatchActions,
  Duration,
  aws_events as events,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_logs as logs,
  RemovalPolicy,
  Size,
  Stack,
  type StackProps,
  aws_s3 as s3,
  aws_sns as sns,
  aws_sqs as sqs,
  aws_events_targets as targets,
} from "aws-cdk-lib";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import type { Construct } from "constructs";
import { config } from "dotenv";

import { requireEnv } from "./fromEnv";
import { createLiveGameAlerts } from "./liveGameAlertsFunction";

config();

export class CdkStackProd extends Stack {
  // fallow-ignore-next-line complexity -- declarative infra wiring; the DLQ loop mirrors the existing per-function alarm loop
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const missingEnv: string[] = [];
    const environment: { [key: string]: string } = {
      API_HOST: requireEnv("API_HOST", missingEnv),
      AWS_AK_ID: requireEnv("AWS_AK_ID", missingEnv),
      AWS_R: requireEnv("AWS_R", missingEnv),
      AWS_SAK_ID: requireEnv("AWS_SAK_ID", missingEnv),
      BACKUP_BUCKET_NAME: "aswnn-mysql-backup.prod",
      BACKUP_KEEP_COUNT: process.env.BACKUP_KEEP_COUNT ?? "10",
      DATABASE_URL: requireEnv("DATABASE_URL_PROD", missingEnv),
      domain: requireEnv("DOMAIN_PROD", missingEnv),
      EMAIL_FROM: requireEnv("EMAIL_FROM_PROD", missingEnv),
      EMAIL_LINK_SECRET: process.env.EMAIL_LINK_SECRET ?? "",
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: requireEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", missingEnv),
      NODE_OPTIONS: "--enable-source-maps",
      TWILIO_ACCOUNT_SID: requireEnv("TWILIO_ACCOUNT_SID", missingEnv),
      TWILIO_AUTH_TOKEN: requireEnv("TWILIO_AUTH_TOKEN", missingEnv),
      TWILIO_PHONE_NUMBER: requireEnv("TWILIO_PHONE_NUMBER", missingEnv),
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY ?? "",
      VAPID_PRIVATE_KEY: requireEnv("VAPID_PRIVATE_KEY", missingEnv),
    };

    // An error annotation fails synth/deploy for this stack. Throwing would not: bin/cdk-typescript.ts catches
    // constructor errors, and a partially built stack would delete the resources not yet defined when deployed.
    if (missingEnv.length > 0) {
      Annotations.of(this).addError(
        `Missing environment variables: ${missingEnv.join(", ")}. Set them in apps/cron/.env before deploying.`,
      );
    }

    // Minified bundles: smaller upload, faster cold start. Source maps keep stack traces readable.
    const currentWeekUpdaterProd = new NodejsFunction(this, "CurrentWeekUpdaterProd", {
      bundling: {
        externalModules: [],
        minify: true,
        nodeModules: [],
        sourceMap: true,
      },
      entry: "./functions/currentWeekUpdater.ts",
      environment,
      functionName: "CurrentWeekUpdaterProd",
      handler: "handler",
      memorySize: 512,
      retryAttempts: 0,
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: Duration.minutes(5),
    });

    const onceAnHourScheduleRule = new events.Rule(this, "onceAnHourScheduleRule", {
      schedule: events.Schedule.cron({
        day: "*",
        hour: "*",
        minute: "0",
        month: "1,9-12",
        year: "*",
      }),
    });

    const backupBucketProd = new s3.Bucket(this, "aswnn-mysql-backup.prod", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      bucketName: "aswnn-mysql-backup.prod",
    });

    const backupNflDatabaseProd = new NodejsFunction(this, "BackupNflDatabaseProd", {
      bundling: {
        externalModules: [],
        minify: true,
        nodeModules: [],
        sourceMap: true,
      },
      entry: "./functions/backupNflDatabase.ts",
      environment,
      ephemeralStorageSize: Size.mebibytes(1024),
      functionName: "BackupNflDatabaseProd",
      handler: "handler",
      memorySize: 2048,
      retryAttempts: 0,
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: Duration.seconds(300),
    });

    backupBucketProd.grantReadWrite(backupNflDatabaseProd);
    backupBucketProd.grantDelete(backupNflDatabaseProd);

    const twiceADayScheduleRule = new events.Rule(this, "twiceADayScheduleRule", {
      schedule: events.Schedule.cron({
        day: "*",
        hour: "4,16",
        minute: "55",
        month: "*",
        year: "*",
      }),
    });

    const futureGameUpdaterProd = new NodejsFunction(this, "FutureGameUpdaterProd", {
      bundling: {
        externalModules: [],
        minify: true,
        nodeModules: [],
        sourceMap: true,
      },
      entry: "./functions/futureGameUpdater.ts",
      environment,
      functionName: "FutureGameUpdaterProd",
      handler: "handler",
      memorySize: 512,
      retryAttempts: 0,
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: Duration.minutes(5),
    });

    const twiceADayOnTheHalfHoursScheduleRule = new events.Rule(this, "twiceADayOnTheHalfHoursScheduleRule", {
      schedule: events.Schedule.cron({
        day: "*",
        hour: "4,16",
        minute: "30",
        month: "1,9-12",
        year: "*",
      }),
    });

    const liveGameUpdaterProd = new NodejsFunction(this, "LiveGameUpdaterProd", {
      bundling: {
        externalModules: [],
        minify: true,
        nodeModules: [],
        sourceMap: true,
      },
      entry: "./functions/liveGameUpdater.ts",
      environment,
      functionName: "LiveGameUpdaterProd",
      handler: "handler",
      memorySize: 512,
      retryAttempts: 0,
      runtime: lambda.Runtime.NODEJS_24_X,
      // Shorter than the 5-minute schedule so a hung run (e.g. a stalled database) ends before the next one starts.
      // Normal runs take about 1 second; the slowest healthy run all season was 97 seconds.
      timeout: Duration.minutes(4),
    });

    const every5MinutesScheduleRule = new events.Rule(this, "every5MinutesScheduleRule", {
      enabled: true,
      schedule: events.Schedule.cron({
        day: "*",
        hour: "*",
        minute: "*/5",
        month: "1,9-12",
        year: "*",
      }),
    });

    // Created up front because the memory metric filter below needs the log group to exist, and Lambda only creates it
    // on the first invocation. The older functions' groups already exist. Kept a month, as this runs every minute.
    const liveGameAlertsProdLogGroup = new logs.LogGroup(this, "LiveGameAlertsProdLogs", {
      logGroupName: "/aws/lambda/LiveGameAlertsProd",
      removalPolicy: RemovalPolicy.RETAIN,
      retention: logs.RetentionDays.ONE_MONTH,
    });
    const liveGameAlertsProd = createLiveGameAlerts(this, {
      enabled: true,
      environment,
      logGroup: liveGameAlertsProdLogGroup,
      suffix: "Prod",
    });

    const resetPoolProd = new NodejsFunction(this, "ResetPoolProd", {
      bundling: {
        externalModules: [],
        minify: true,
        nodeModules: [],
        sourceMap: true,
      },
      entry: "./functions/resetPool.ts",
      environment,
      functionName: "ResetPoolProd",
      handler: "handler",
      memorySize: 256,
      retryAttempts: 0,
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: Duration.seconds(300),
    });

    const alertsTopic = new sns.Topic(this, "ProdAlertsTopic", {
      displayName: "NFL Pool Prod Alerts",
      topicName: "nfl-pool-prod-alerts",
    });

    alertsTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ["sns:Publish"],
        conditions: { StringEquals: { "aws:SourceAccount": Stack.of(this).account } },
        principals: [new iam.ServicePrincipal("cloudwatch.amazonaws.com")],
        resources: [alertsTopic.topicArn],
        sid: "AllowCloudWatchAlarmsToPublish",
      }),
    );

    const scheduledFunctions: Array<{ fn: NodejsFunction; rule: events.Rule }> = [
      { fn: backupNflDatabaseProd, rule: twiceADayScheduleRule },
      { fn: currentWeekUpdaterProd, rule: onceAnHourScheduleRule },
      { fn: futureGameUpdaterProd, rule: twiceADayOnTheHalfHoursScheduleRule },
      { fn: liveGameUpdaterProd, rule: every5MinutesScheduleRule },
      { fn: liveGameAlertsProd.fn, rule: liveGameAlertsProd.rule },
    ];

    for (const { fn, rule } of scheduledFunctions) {
      const functionName = fn.node.id;

      // Scheduled invocations run with retryAttempts: 0, so a failed run would otherwise be
      // dropped silently; the DLQ keeps the event so it can be inspected and replayed.
      const dlq = new sqs.Queue(this, `${functionName}Dlq`, {
        queueName: `nfl-pool-prod-${functionName}-dlq`,
        retentionPeriod: Duration.days(14),
      });

      const dlqAlarm = new cloudwatch.Alarm(this, `${functionName}DlqAlarm`, {
        alarmDescription: `${functionName} has undelivered scheduled invocations in its dead-letter queue. Inspect and fix the failure, then replay the event by re-invoking the Lambda.`,
        alarmName: `nfl-pool-prod-${functionName}-dlq`,
        evaluationPeriods: 1,
        metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
        threshold: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      dlqAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alertsTopic));

      rule.addTarget(new targets.LambdaFunction(fn, { deadLetterQueue: dlq }));
    }

    const prodFunctions: Array<{ fn: NodejsFunction; logGroup?: logs.ILogGroup; memorySize: number }> = [
      { fn: backupNflDatabaseProd, memorySize: 2048 },
      { fn: currentWeekUpdaterProd, memorySize: 512 },
      { fn: futureGameUpdaterProd, memorySize: 512 },
      { fn: liveGameUpdaterProd, memorySize: 512 },
      { fn: liveGameAlertsProd.fn, logGroup: liveGameAlertsProdLogGroup, memorySize: 512 },
      { fn: resetPoolProd, memorySize: 256 },
    ];

    for (const { fn, logGroup, memorySize } of prodFunctions) {
      const functionName = fn.node.id;
      const memoryAlarmThreshold = Math.round(memorySize * 0.9);

      const errorsAlarm = new cloudwatch.Alarm(this, `${functionName}ErrorsAlarm`, {
        alarmDescription: `${functionName} reported at least one invocation error (includes timeouts and out-of-memory kills). Check logs at /aws/lambda/${functionName}.`,
        alarmName: `nfl-pool-prod-${functionName}-errors`,
        evaluationPeriods: 1,
        metric: fn.metricErrors({ period: Duration.minutes(5) }),
        threshold: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      errorsAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alertsTopic));

      // Lambda created these log groups on first invocation, so they are not CDK resources and never expire. A
      // LogGroup construct would fail on the existing name; LogRetention only sets the retention policy.
      if (!logGroup) {
        new logs.LogRetention(this, `${functionName}LogRetention`, {
          logGroupName: `/aws/lambda/${functionName}`,
          retention: logs.RetentionDays.SIX_MONTHS,
        });
      }

      // MemoryUtilization is not emitted in this account, so track the "Max Memory Used" value from each
      // invocation's REPORT line via a log metric filter instead. The pattern names every field up to "Max Memory
      // Used" and ends with "...", so it anchors on the start of the REPORT line and ignores whatever follows. That
      // way warm runs, cold starts (trailing "Init Duration") and timeouts (trailing "Status: timeout") all count.
      const functionLogGroup =
        logGroup ?? logs.LogGroup.fromLogGroupName(this, `${functionName}LogGroup`, `/aws/lambda/${functionName}`);

      const memoryMetricFilter = new logs.MetricFilter(this, `${functionName}MemoryMetricFilter`, {
        filterPattern: logs.FilterPattern.literal(
          "[report=REPORT, requestIdLabel, requestId, durationLabel, duration, durationUnit, billed, billedDurationLabel, billedDuration, billedUnit, memory, sizeLabel, memorySize, sizeUnit, max=Max, memoryLabel, usedLabel, memUsed, ...]",
        ),
        logGroup: functionLogGroup,
        metricName: `${functionName}MaxMemoryMB`,
        metricNamespace: "NFLPool/Lambda",
        metricValue: "$memUsed",
      });

      const memoryAlarm = new cloudwatch.Alarm(this, `${functionName}MemoryAlarm`, {
        alarmDescription: `${functionName} used ${memoryAlarmThreshold}+ MB of its ${memorySize} MB in a single invocation. Consider raising memorySize in cdk-stack-prod.ts.`,
        alarmName: `nfl-pool-prod-${functionName}-memory`,
        evaluationPeriods: 1,
        metric: memoryMetricFilter.metric({ period: Duration.minutes(5), statistic: cloudwatch.Stats.MAXIMUM }),
        threshold: memoryAlarmThreshold,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      memoryAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alertsTopic));

      // The live updater catches a failure per game so one bad game cannot stop the rest, which means the
      // invocation still succeeds and the errors alarm above never fires. In December 2026 a rejected database
      // write went unnoticed for a week that way, so alarm on the caught-failure and database-error log lines too.
      if (fn === liveGameUpdaterProd) {
        const loggedErrorsMetricFilter = new logs.MetricFilter(this, `${functionName}LoggedErrorsMetricFilter`, {
          filterPattern: logs.FilterPattern.anyTerm("Failed to process game update", "Kysely error"),
          logGroup: functionLogGroup,
          metricName: `${functionName}LoggedErrors`,
          metricNamespace: "NFLPool/Lambda",
          metricValue: "1",
        });

        const loggedErrorsAlarm = new cloudwatch.Alarm(this, `${functionName}LoggedErrorsAlarm`, {
          alarmDescription: `${functionName} logged a database error or failed to process a game, although the invocation itself succeeded. Scores or standings may be stale. Check logs at /aws/lambda/${functionName}.`,
          alarmName: `nfl-pool-prod-${functionName}-logged-errors`,
          evaluationPeriods: 1,
          metric: loggedErrorsMetricFilter.metric({ period: Duration.minutes(5), statistic: cloudwatch.Stats.SUM }),
          threshold: 1,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        });
        loggedErrorsAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alertsTopic));
      }
    }
  }
}
