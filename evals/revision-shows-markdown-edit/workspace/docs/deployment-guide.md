# Deployment approval guide

Every production release goes through an approval request tracked by `ops-bot`.
Requests link the target commit, the pull request under review, and the service owner
who signs off before rollout.

## Approval lifecycle

1. Open a pull request against `main` and wait for required CI checks to pass.
2. Trigger `ops-bot request` from the pull request thread to open a deployment approval
   request for the head commit.
3. A service owner reviews the release notes and records their approval or rejection.
4. Once approved, the release pipeline promotes the build to production and closes the
   request automatically.

Approvers close stale requests manually during Friday triage.

## Stale requests

An approval request becomes stale whenever a newer commit supersedes the branch head or
the linked pull request is abandoned. Stale requests should not block an urgent hotfix,
provided the hotfix carries its own passing CI run and service-owner approval.

## Rollback rules

If error rates climb after a rollout, run `ops-bot rollback <deploy-id>` to redeploy
the previous verified artifact without opening a new approval request. Record the
incident link on the rolled-back deployment thread within one business day so the
release history stays complete.
