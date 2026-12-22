// .vscode-test.xproc.js - not the test suite: lints a folder of XProc files (see test/xproc-corpus/xprocLint.test.ts)
const { defineConfig } = require('@vscode/test-cli');

module.exports = defineConfig({
	files: 'out/test/xproc-corpus/**/*.test.js',
	launchArgs: ['--user-data-dir', require('path').join(require('os').tmpdir(), 'xproc-lint-user-data')],
	mocha: { timeout: 0 }
});
