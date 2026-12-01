---
name: bedrock-iam-policy-already-present
description: The bedrock:InvokeModel IAM fix for error 5fbf0e90ae is already committed in amplify/backend.ts; the production Lambda predates it and needs a redeploy.
metadata:
  type: project
---

The chat Lambda's AccessDeniedException on `bedrock:InvokeModel` for inference-profile `arn:aws:bedrock:ap-south-1:484907483534:inference-profile/global.anthropic.claude-haiku-4-5-20251001-v1:0` is fixed in code by `amplify/backend.ts:18-35`, which attaches a least-privilege policy (`bedrock:InvokeModel` on the foundation-model and `inference-profile/global.anthropic.claude-haiku-4-5-20251001-v1:0` ARNs, plus `aws-marketplace:ViewSubscriptions/Subscribe`) to `backend.chat.resources.lambda` via `addToRolePolicy`. `account` comes from `Stack.of(chatLambda).account`, resolving to the deployment account at deploy time.

Because the pattern matches the failing ARN exactly, no code change is required — the fix is already committed. The production error means the deployed Lambda role was created before this policy existed; redeploying the Amplify backend (`amplify deploy`) attaches the policy to the execution role. This also covers sibling issue f4cbb8d0bd (marketplace access denied). See `.auto-debug/verdict.txt`. Related: [[auto-debug-workflow]].
