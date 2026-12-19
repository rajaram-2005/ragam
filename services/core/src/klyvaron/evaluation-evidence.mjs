import { canonicalProvenanceSha256 } from './provenance.mjs'
import { evaluateAdaptiveTraining } from '../adaptive/training-orchestrator.mjs'

const SHA256 = /^[a-f0-9]{64}$/i
const EVALUATION_REPORT_SCHEMA = 'klyvaron.held-out-evaluation.v1'

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function hasOnlyKeys(value, keys) { return isRecord(value) && Object.keys(value).every((key) => keys.includes(key)) }
function validModelId(value) { return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{1,127}$/i.test(value) }
function validSha(value) { return typeof value === 'string' && SHA256.test(value) }
function digest(value) {
  try { return canonicalProvenanceSha256(value) } catch { return null }
}
function isJsonValue(value, depth = 0) {
  if (depth > 12) return false
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((entry) => isJsonValue(entry, depth + 1))
  return isRecord(value) && Object.entries(value).every(([key, child]) =>
    !/(?:api.?key|secret|password|credential|private.?key|prompt|completion|chat|example|raw.?data)/i.test(key)
    && isJsonValue(child, depth + 1))
}

const EVALUATION_BODY_KEYS = [
  'schema', 'modelId', 'mode', 'trainingRunReportSha256', 'artifactSha256', 'heldOutManifestSha256',
  'outOfDomainManifestSha256', 'heldOutSeparated', 'outOfDomainEvaluated',
  'contaminationReviewStatus', 'metrics', 'adaptiveChecks', 'adaptiveEvaluation',
]

function evaluationBody(report) {
  return Object.fromEntries(EVALUATION_BODY_KEYS.map((key) => [key, report[key]]))
}

function validEvaluationChecks(value) {
  return hasOnlyKeys(value, ['artifactValid', 'evaluationPassed', 'nativeInferencePassed', 'rolledBack', 'measuredWallMs'])
    && typeof value.artifactValid === 'boolean'
    && typeof value.evaluationPassed === 'boolean'
    && typeof value.nativeInferencePassed === 'boolean'
    && typeof value.rolledBack === 'boolean'
    && (value.measuredWallMs === null || (Number.isFinite(value.measuredWallMs) && value.measuredWallMs >= 0))
}

function validMetrics(value) {
  return isRecord(value) && Object.keys(value).length > 0 && Object.keys(value).length <= 128
    && Object.entries(value).every(([name, metric]) => /^[a-z][a-z0-9._-]{0,63}$/i.test(name) && Number.isFinite(metric))
}

function deriveAdaptiveEvaluation(checks, mode) {
  return evaluateAdaptiveTraining({
    mode,
    artifactValid: checks.artifactValid,
    evaluationPassed: checks.evaluationPassed,
    nativeInferencePassed: checks.nativeInferencePassed,
    rolledBack: checks.rolledBack,
    measuredWallMs: checks.measuredWallMs,
  })
}

function validEvaluationBody(report, { modelId, trainingRunReportSha256, artifactSha256, mode } = {}) {
  if (!hasOnlyKeys(report, [...EVALUATION_BODY_KEYS, 'status', 'passed', 'blockers', 'reportSha256', 'attestation'])
    || report.schema !== EVALUATION_REPORT_SCHEMA || !validModelId(report.modelId)
    || (modelId !== undefined && report.modelId !== modelId)
    || !['lightweight_adapter', 'full_fine_tune'].includes(report.mode)
    || (mode !== undefined && report.mode !== mode)
    || !validSha(report.trainingRunReportSha256)
    || (trainingRunReportSha256 !== undefined && report.trainingRunReportSha256 !== trainingRunReportSha256)
    || !validSha(report.artifactSha256) || (artifactSha256 !== undefined && report.artifactSha256 !== artifactSha256)
    || !validSha(report.heldOutManifestSha256) || !validSha(report.outOfDomainManifestSha256)
    || report.heldOutManifestSha256 === report.outOfDomainManifestSha256
    || report.heldOutSeparated !== true || report.outOfDomainEvaluated !== true
    || report.contaminationReviewStatus !== 'passed'
    || !validMetrics(report.metrics) || !validEvaluationChecks(report.adaptiveChecks)
    || report.status !== 'passed' || report.passed !== true
    || !Array.isArray(report.blockers) || report.blockers.length !== 0
    || !validSha(report.reportSha256)) return false
  let expectedAdaptive
  try { expectedAdaptive = deriveAdaptiveEvaluation(report.adaptiveChecks, report.mode) } catch { return false }
  if (!expectedAdaptive.passed || canonicalProvenanceSha256(expectedAdaptive) !== canonicalProvenanceSha256(report.adaptiveEvaluation)) return false
  return digest(evaluationBody(report)) === report.reportSha256
}

/** Prepare an evaluation record; Adaptive alone determines whether its independent checks pass. */
export function prepareKlyvaronEvaluationReport(input = {}) {
  const adaptiveChecks = input.adaptiveChecks
  let adaptiveEvaluation = null
  if (validEvaluationChecks(adaptiveChecks)) adaptiveEvaluation = deriveAdaptiveEvaluation(adaptiveChecks, input.mode)
  const body = {
    schema: EVALUATION_REPORT_SCHEMA,
    modelId: input.modelId,
    mode: input.mode,
    trainingRunReportSha256: input.trainingRunReportSha256,
    artifactSha256: input.artifactSha256,
    heldOutManifestSha256: input.heldOutManifestSha256,
    outOfDomainManifestSha256: input.outOfDomainManifestSha256,
    heldOutSeparated: input.heldOutSeparated,
    outOfDomainEvaluated: input.outOfDomainEvaluated,
    contaminationReviewStatus: input.contaminationReviewStatus,
    metrics: input.metrics,
    adaptiveChecks,
    adaptiveEvaluation,
  }
  const reportBody = evaluationBody(body)
  const report = {
    ...reportBody,
    status: 'passed',
    passed: true,
    blockers: [],
    reportSha256: digest(reportBody),
  }
  const complete = validModelId(body.modelId) && validEvaluationBody(report)
  if (!complete) return { status: 'blocked', passed: false, blockers: ['held-out evaluation evidence is incomplete or Adaptive rejected its checks'], report: null, attestationPayload: null }
  return {
    status: 'passed',
    passed: true,
    blockers: [],
    report,
    attestationPayload: {
      schema: 'klyvaron.evidence-attestation.v1',
      purpose: 'held_out_evaluation',
      modelId: report.modelId,
      evidenceSha256: report.reportSha256,
    },
  }
}

export function isValidKlyvaronEvaluationReport(report, options = {}) {
  return validEvaluationBody(report, options)
}
