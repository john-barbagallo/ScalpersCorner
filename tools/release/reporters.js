// The gate (verify-release.mjs) sets VERIFY_JSON to a file: every vitest run writes its full report there for accounting.mjs.
export const verifyReporters = () => (process.env.VERIFY_JSON ? { reporters: ['default', 'json'], outputFile: { json: process.env.VERIFY_JSON } } : {})
