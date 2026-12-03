#!/usr/bin/env node
import { qualifyHsgEngine, qualificationDigest } from '../src/klyvaron/hsg/qualification.mjs'

const report = qualifyHsgEngine({
  runPerformance: true,
  warmupRuns: Number(process.env.HSG_BENCHMARK_WARMUPS ?? 1),
  measuredRuns: Number(process.env.HSG_BENCHMARK_RUNS ?? 5),
  sampleFrames: Number(process.env.HSG_BENCHMARK_VIDEO_FRAMES ?? 4),
})
report.digest = qualificationDigest(report)
process.stdout.write(JSON.stringify(report, null, 2) + '\n')
if (report.status !== 'qualified') process.exitCode = 1
