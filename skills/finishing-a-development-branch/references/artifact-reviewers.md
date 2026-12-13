# Artifact-Specific Reviewers

Part of `finishing-a-development-branch` Step 1.5. Read from disk at the review gate so it survives compaction.

Run `git diff <base-branch>...HEAD --name-only` to detect which artifact types changed, and dispatch matching reviewers in parallel with `/review all`:

| If diff contains | Agent | Key inputs |
|-----------------|-------|------------|
| `.github/workflows/`, `.gitlab-ci.yml`, `Jenkinsfile`, `.ai/*/ci/` | `ci-reviewer` | `CI_CONFIG_PATH`, `PROJECT_ROOT` |
| `tests/performance/` | `load-test-reviewer` | `SCRIPT_PATH`, `SPEC_PATH`, `SLO_PATH` |
| `tests/visual/` | `visual-regression-reviewer` | `TEST_FILES`, `SNAPSHOT_DIR` |
| `tests/chaos/` | `chaos-reviewer` | `TEST_FILES`, `HLD_PATH` |
| `.*github/workflows.*dast.*\.yml`, `.zap/` | `dast-reviewer` | `CI_CONFIG_PATH`, `OPENAPI_PATH` |
| `wiki/guides/incident-response.md`, `wiki/guides/postmortem-template.md` | `incident-response-reviewer` | `PROCESS_PATH`, `POSTMORTEM_PATH` |
| `wiki/ONBOARDING.md` | `onboarding-reviewer` | `ONBOARDING_PATH`, `HLD_PATH` |
| `wiki/architecture/*versioning*`, `wiki/guides/api-versioning*` | `api-versioning-reviewer` | `ADR_PATH`, `POLICY_PATH`, `OPENAPI_PATH` |
| `api/`, `.proto`, `openapi.` | `api-contract-reviewer` | `SPEC_PATH`, `PROTOCOL`, `SPEC_SOURCE_PATH` |
| `tests/integration/` | `integration-test-reviewer` | `TEST_FILES`, `SPEC_PATH` |
| `.ai/*/deployment/` | `deployment-reviewer` | `ROLLBACK_PATH`, `SMOKE_TEST_PATH`, `RUNBOOK_PATH` |
| `.ai/*/observability/`, `wiki/guides/alerts`, `wiki/guides/runbooks/` | `observability-reviewer` | `SLO_PATH`, `ALERTS_PATH`, `RUNBOOK_DIR` |
| `.ai/*/hld/` | `hld-reviewer` | `HLD_PATH`, `SPEC_PATH` |
| `tests/e2e/` | `e2e-reviewer` + `accessibility-reviewer` | `TEST_FILES`, `SPEC_PATH`, `BUSINESS_CONTEXT_PATH` |
| `wiki/guides/feature-flag-registry.md` | `feature-flag-reviewer` | `REGISTRY_PATH`, `CODE_PATH` |
| `infra/` | `iac-reviewer` | `IAC_DIR`, `TOOL` |
| `.ai/*/lld/*-schema.md` | `database-erd-reviewer` | `ERD_PATH`, `SPEC_PATH` |
| `.ai/*/lld/*-sequences.md` | `sequence-diagram-reviewer` | `DIAGRAM_PATH`, `HLD_PATH`, `SPEC_PATH` |
