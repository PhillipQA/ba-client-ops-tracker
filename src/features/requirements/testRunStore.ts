// RTM › Test runs: the matrix's test runs, loaded from the server and kept up to date (useRtmTestRuns).
import { useEffect, useState } from 'react'
import { request } from './TestCases'
import { type RtmDefect } from './defects'
import type { ImportResult } from './testImport'
import {
  type EvidenceFile,
  type ResultLine,
  type RunProgress,
  type StepResult,
  type TestRelease,
  type TestResult,
  type TestRun,
  type TestRunFields,
} from './testRuns'

export const RUNS = '/api/requirements/test-runs'
export type RunWithProgress = TestRun & { progress: RunProgress }
/** The open RTM's releases and test runs (with progress) and each case's latest result, with the run actions. */
export function useRtmTestRuns(matrixId: string | undefined, onResults?: () => void) {
  const [data, setData] = useState<{
    releases: TestRelease[]
    runs: RunWithProgress[]
    latest: Record<string, ResultLine>
  }>({ releases: [], runs: [], latest: {} })
  const [loaded, setLoaded] = useState(''),
    [error, setError] = useState(''),
    [version, setVersion] = useState(0)
  useEffect(() => {
    setError('')
    if (!matrixId) {
      setData({ releases: [], runs: [], latest: {} })
      setLoaded('')
      return
    }
    const controller = new AbortController()
    request(`${RUNS}?matrixId=${encodeURIComponent(matrixId)}`, 'GET', undefined, controller.signal)
      .then(result => {
        setData({ releases: result.releases || [], runs: result.runs || [], latest: result.latest || {} })
        setLoaded(matrixId)
      })
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
    return () => controller.abort()
  }, [matrixId, version])
  const reload = () => setVersion(v => v + 1)
  const changed = () => {
    reload()
    onResults?.()
  }
  return {
    ...data,
    ready: Boolean(matrixId) && loaded === matrixId,
    error,
    reload,
    async create(fields: TestRunFields, retestOf = '') {
      const result = await request(RUNS, 'POST', { matrixId, run: fields, retestOf })
      reload()
      return result.run as TestRun
    },
    /** A new run from an automated test report: the matched cases with their results. */
    async importResults(body: {
      run: Pick<TestRunFields, 'name' | 'release' | 'build' | 'environment'>
      source: string
      results: ImportResult[]
    }) {
      const result = await request(`${RUNS}/import`, 'POST', { matrixId, ...body })
      changed()
      return result as {
        run: TestRun
        counts: { passed: number; failed: number; skipped: number }
        defects: RtmDefect[]
      }
    },
    async update(run: TestRun, fields: TestRunFields, status?: TestRun['status']) {
      const result = await request(`${RUNS}/${run.id}`, 'PUT', { run: fields, revision: run.revision, status })
      reload()
      return result.run as TestRun
    },
    async remove(run: TestRun) {
      await request(`${RUNS}/${run.id}`, 'DELETE')
      changed()
    },
    async open(runId: string) {
      return (await request(`${RUNS}/${runId}`)) as { run: TestRun; results: TestResult[] }
    },
    /** Saves a case's result; with the defects a retest closed or reopened. */
    async record(run: TestRun, caseId: string, body: { steps: StepResult[]; note: string; revision: number }) {
      const result = await request(`${RUNS}/${run.id}/results/${caseId}`, 'PUT', body)
      changed()
      return { result: result.result as TestResult, defects: (result.defects || []) as RtmDefect[] }
    },
    async attach(run: TestRun, caseId: string, file: File) {
      if (file.size > 10 * 1024 * 1024) throw new Error('Evidence files must be 10 MB or smaller.')
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
        reader.onerror = () => reject(new Error('The file could not be read.'))
        reader.readAsDataURL(file)
      })
      const result = await request(`${RUNS}/${run.id}/results/${caseId}/evidence`, 'POST', {
        fileName: file.name,
        mimeType: file.type,
        dataBase64,
      })
      return result.result as TestResult
    },
    async detach(run: TestRun, caseId: string, file: EvidenceFile) {
      const result = await request(`${RUNS}/${run.id}/results/${caseId}/evidence/${file.id}`, 'DELETE')
      return result.result as TestResult
    },
  }
}
export type RunStore = ReturnType<typeof useRtmTestRuns>
