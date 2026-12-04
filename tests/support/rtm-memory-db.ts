type Row = Record<string, any>

/** The test tables in memory, with their primary and unique keys. Selected columns are ignored: whole rows come back. */
export function memoryDb(missing: string[] = []) {
  const tables: Record<string, Row[]> = {
    tenant_test_cases: [],
    tenant_releases: [],
    tenant_test_runs: [],
    tenant_test_results: [],
    tenant_defects: [],
  }
  const keys: Record<string, (r: Row) => string[]> = {
    tenant_test_cases: r => [`${r.tenant_id}|${r.id}`, `${r.tenant_id}|${r.matrix_id}|${String(r.code).toLowerCase()}`],
    tenant_releases: r => [`${r.tenant_id}|${r.id}`, `${r.tenant_id}|${r.matrix_id}|${String(r.name).toLowerCase()}`],
    tenant_test_runs: r => [`${r.tenant_id}|${r.id}`],
    tenant_test_results: r => [`${r.tenant_id}|${r.run_id}|${r.case_id}`],
    tenant_defects: r => [`${r.tenant_id}|${r.id}`, `${r.tenant_id}|${r.matrix_id}|${String(r.code).toLowerCase()}`],
  }
  class Query {
    action = 'read'
    values: Row[] = []
    filters: ((row: Row) => boolean)[] = []
    one = false
    constructor(public table: string) {}
    select() {
      return this
    }
    insert(v: Row | Row[]) {
      this.action = 'insert'
      this.values = Array.isArray(v) ? v : [v]
      return this
    }
    update(v: Row) {
      this.action = 'update'
      this.values = [v]
      return this
    }
    delete() {
      this.action = 'delete'
      return this
    }
    eq(c: string, v: any) {
      this.filters.push(r => r[c] === v)
      return this
    }
    maybeSingle() {
      this.one = true
      return this
    }
    then(resolve: any, reject: any) {
      return Promise.resolve(this.run()).then(resolve, reject)
    }
    run() {
      if (missing.includes(this.table))
        return { data: null, error: { code: '42P01', message: 'relation does not exist' } }
      const rows = tables[this.table]
      if (this.action === 'insert') {
        const taken = new Set(rows.flatMap(keys[this.table]))
        if (this.values.some(v => keys[this.table](v).some(k => taken.has(k))))
          return { data: null, error: { code: '23505' } }
        rows.push(...structuredClone(this.values))
        return { data: null, error: null }
      }
      const matched = rows.filter(r => this.filters.every(f => f(r)))
      if (this.action === 'update') {
        matched.forEach(r => Object.assign(r, structuredClone(this.values[0])))
        return { data: null, error: null }
      }
      if (this.action === 'delete') {
        for (const r of matched) rows.splice(rows.indexOf(r), 1)
        return { data: null, error: null }
      }
      return { data: this.one ? structuredClone(matched[0] ?? null) : structuredClone(matched), error: null }
    }
  }
  return { from: (t: string) => new Query(t), tables }
}
