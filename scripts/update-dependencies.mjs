#!/usr/bin/env node
/**
 * Updates every dependency to its newest minor or patch release, then rebuilds the lockfiles.
 *
 *   npm run deps:update               # releases at least 3 days old
 *   npm run deps:update -- --days 0   # include today's, for a security fix that can't wait
 *
 * The waiting period keeps out hijacked npm releases, which are usually pulled within hours.
 * It changes package.json and package-lock.json here and in extension-test/, reinstalls
 * node_modules, and exits with an error if npm still knows of a vulnerability. Major versions are
 * listed at the end, to take one at a time.
 */
import { execFileSync } from "child_process"
import { readFileSync, rmSync } from "fs"
import { dirname, join } from "path"
import { fileURLToPath } from "url"

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..")
const daysAt = process.argv.indexOf("--days")
const days = daysAt === -1 ? 3 : Number(process.argv[daysAt + 1])
if (!Number.isInteger(days) || days < 0) {
  console.error("Usage: npm run deps:update [-- --days <whole number>]")
  process.exit(1)
}
const before = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

function run(cwd, command, ...args) {
  console.log(`\n$ ${command} ${args.join(" ")}`)
  execFileSync(command, args, { cwd, stdio: "inherit" })
}

/** Like run, for commands that exit with an error when they have something to report */
function report(cwd, command, ...args) {
  try {
    run(cwd, command, ...args)
    return true
  } catch {
    return false
  }
}

function update(dir, workspaces) {
  const ncu = ["-y", "npm-check-updates@latest", "-u", "--target", "minor", "--cooldown", String(days)]
  run(dir, "npx", ...ncu, ...(workspaces.length > 0 ? ["--root", "--workspaces"] : []))

  // Start from nothing: `npm update` crashes on this tree, and with node_modules in place npm
  // leaves the other platforms' binaries out of the lockfile, which breaks the Mac release
  for (const workspace of ["", ...workspaces]) {
    rmSync(join(dir, workspace, "node_modules"), { recursive: true, force: true })
  }
  rmSync(join(dir, "package-lock.json"), { force: true })
  // npm 10, which comes with Node 22, crashes too. The second pass marks the platform binaries as
  // optional, without which `npm ci` refuses to install.
  for (let pass = 0; pass < 2; pass++) {
    run(dir, "npx", "-y", "npm@11", "install", "--package-lock-only", "--ignore-scripts", `--before=${before}`)
  }

  const { packages } = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"))
  const required = Object.keys(packages).filter((name) => {
    const { os, cpu, optional } = packages[name]
    return (os || cpu) && !optional
  })
  if (required.length > 0) {
    throw new Error(`package-lock.json requires packages for one platform only: ${required.join(", ")}`)
  }
}

const { workspaces } = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8"))
const testExtensionDir = join(rootDir, "extension-test")
update(rootDir, workspaces)
update(testExtensionDir, [])

run(rootDir, "npm", "ci", "--ignore-scripts")
run(rootDir, "npm", "run", "postinstall", "--workspace=extension")
// The native app loads these at runtime (CI checks this too)
execFileSync("npm", ["ls", "--omit=dev", "--all", "--workspace=native"], { cwd: rootDir, stdio: "ignore" })

console.log("\nNewer versions this didn't take (majors, and releases still in the waiting period):")
report(rootDir, "npm", "outdated")

const clean = [rootDir, testExtensionDir].map((dir) => report(dir, "npm", "audit", "--package-lock-only"))
if (clean.includes(false)) {
  console.error(
    "\nnpm still reports vulnerabilities. If the fix is newer than the waiting period, run again with --days 0." +
      "\nIf a package pins the vulnerable version, add it to `overrides` in package.json (see CLAUDE.md).",
  )
  process.exit(1)
}
console.log("\nDone. Next: npm run check, npm run test:all, npm run build:all and npm run test:e2e.")
