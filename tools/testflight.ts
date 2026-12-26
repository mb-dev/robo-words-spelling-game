// Builds the iPad app, uploads it to TestFlight and gives it to tester groups. Apple silicon Mac with Xcode only.
//   npm run testflight -- [--groups Internal,Friends] [--notes "What to test"] [--build 7] [--attach] [--dry]
//   --groups   TestFlight groups that get the build (default: every group of the app)
//   --notes    the "What to Test" text testers see
//   --build    build number (default: highest on App Store Connect + 1)
//   --attach   skip build and upload; give the newest (or --build) uploaded build to the groups
//   --dry      print the plan and stop
// Needs, from the environment (never from the repo): ASC_KEY_ID and ASC_ISSUER_ID of an App Store Connect API key
// whose file is ~/.appstoreconnect/private_keys/AuthKey_<id>.p8 (role App Manager or higher), an "Apple Distribution"
// certificate in the keychain, and an App Store provisioning profile (ASC_PROFILE, default "Robo Words App Store").
// ASC_TEAM_ID is read from the certificate when unset.
import { execFileSync } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Options { groups?: string[]; notes?: string; build?: number; attach: boolean; dry: boolean }
export function parseArgs(args: string[]): Options {
  const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  const build = opt('build');
  if (build !== undefined && !/^[1-9]\d*$/.test(build)) throw new Error('--build is a whole number, 1 or more');
  return { groups: opt('groups')?.split(',').map(g => g.trim()).filter(Boolean), notes: opt('notes'), build: build ? Number(build) : undefined, attach: args.includes('--attach'), dry: args.includes('--dry') };
}
/** One more than the highest build number Apple already has (it refuses a repeat). */
export const nextBuild = (seen: string[]) => Math.max(0, ...seen.map(Number).filter(Number.isFinite)) + 1;
/** Group names (any letter case) to ids; a name Apple does not have is an error, not a silent skip. */
export function pickGroups(all: { id: string; name: string }[], want?: string[]) {
  if (!want) return all;
  return want.map(w => { const g = all.find(a => a.name.toLowerCase() === w.toLowerCase()); if (!g) throw new Error(`No TestFlight group "${w}" (have: ${all.map(a => a.name).join(', ') || 'none'})`); return g; });
}
export const exportPlist = (team: string, bundle: string, profile: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>export</string>
<key>teamID</key><string>${team}</string>
<key>signingStyle</key><string>manual</string>
<key>signingCertificate</key><string>Apple Distribution</string>
<key>provisioningProfiles</key><dict><key>${bundle}</key><string>${profile}</string></dict>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
`;
/** App Store Connect wants a short-lived ES256 token signed with the API key. */
export function token(keyPem: string | Buffer, kid: string, iss: string, now = Math.floor(Date.now() / 1000)) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'ES256', kid, typ: 'JWT' }), body = b64({ iss, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' });
  return `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey(keyPem), dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

interface Item { id: string; type: string; attributes: Record<string, string | boolean | null> }
async function main() {
  const o = parseArgs(process.argv.slice(2)), root = join(fileURLToPath(import.meta.url), '..', '..');
  const need = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`Set ${name} (see the top of tools/testflight.ts)`); return v; };
  const kid = need('ASC_KEY_ID'), iss = need('ASC_ISSUER_ID'), profile = process.env.ASC_PROFILE ?? 'Robo Words App Store';
  const key = readFileSync(join(homedir(), '.appstoreconnect', 'private_keys', `AuthKey_${kid}.p8`));
  const pbx = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  const bundle = /PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/.exec(pbx)?.[1] ?? '', version = /MARKETING_VERSION = ([^;]+);/.exec(pbx)?.[1] ?? '';
  const api = async (path: string, method = 'GET', data?: object): Promise<{ data?: Item | Item[]; errors?: { detail: string }[] }> => {
    const res = await fetch(`https://api.appstoreconnect.apple.com/v1/${path}`, { method, headers: { Authorization: `Bearer ${token(key, kid, iss)}`, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) });
    const json = res.status === 204 ? {} : await res.json() as { data?: Item | Item[]; errors?: { detail: string }[] };
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.errors?.map(e => e.detail).join('; ') ?? ''}`);
    return json;
  };
  const list = async (path: string) => (await api(path)).data as Item[];
  const app = (await list(`apps?filter[bundleId]=${bundle}`))[0];
  if (!app) throw new Error(`No app with bundle ID ${bundle} on App Store Connect`);
  const groups = pickGroups((await list(`apps/${app.id}/betaGroups?limit=50`)).map(g => ({ id: g.id, name: String(g.attributes.name), external: !g.attributes.isInternalGroup, auto: !!g.attributes.hasAccessToAllBuilds })), o.groups) as { id: string; name: string; external: boolean; auto: boolean }[];
  const builds = () => list(`builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${version}&sort=-uploadedDate&limit=50`);
  const seen = (await builds()).map(b => String(b.attributes.version));
  const number = o.build ?? (o.attach ? Math.max(0, ...seen.map(Number)) : nextBuild(seen));
  console.log(`${o.attach ? 'Attach' : 'Build and upload'} ${version} (${number}) → groups: ${groups.map(g => g.name).join(', ') || 'none'}`);
  if (o.dry) return;

  if (!o.attach) {
    const team = process.env.ASC_TEAM_ID ?? /Apple Distribution: .*\(([A-Z0-9]{10})\)/.exec(execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }))?.[1];
    if (!team) throw new Error('No "Apple Distribution" certificate in the keychain; set ASC_TEAM_ID or install one');
    const dir = mkdtempSync(join(tmpdir(), 'robo-testflight-')), archive = join(dir, 'RoboWords.xcarchive'), plist = join(dir, 'export.plist');
    const run = (cmd: string, args: string[]) => { console.log(`> ${cmd} ${args.slice(0, 2).join(' ')} …`); execFileSync(cmd, args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] }); };
    run('npm', ['run', 'ios:sync']);
    // The build number goes on the command line, so the project file never changes for a release.
    run('xcodebuild', ['-project', 'ios/App/App.xcodeproj', '-scheme', 'App', '-configuration', 'Release', '-sdk', 'iphoneos', '-destination', 'generic/platform=iOS', '-derivedDataPath', dir, '-archivePath', archive, `DEVELOPMENT_TEAM=${team}`, `CURRENT_PROJECT_VERSION=${number}`, 'CODE_SIGNING_ALLOWED=NO', 'archive']);
    writeFileSync(plist, exportPlist(team, bundle, profile));
    run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportPath', join(dir, 'export'), '-exportOptionsPlist', plist]);
    for (const step of ['--validate-app', '--upload-app']) run('xcrun', ['altool', step, '-f', join(dir, 'export', 'App.ipa'), '-t', 'ios', '--apiKey', kid, '--apiIssuer', iss]);
    console.log('Uploaded. Waiting for Apple to process the build (usually 5 to 15 minutes)…');
  }
  let build: Item | undefined;
  for (let i = 0; i < 90; i++) { // up to 45 minutes
    build = (await builds()).find(b => b.attributes.version === String(number));
    if (build?.attributes.processingState === 'VALID') break;
    if (build && build.attributes.processingState !== 'PROCESSING') throw new Error(`Build ${number} is ${build.attributes.processingState}`);
    await new Promise(r => setTimeout(r, 30000));
  }
  if (build?.attributes.processingState !== 'VALID') throw new Error(`Build ${number} is not processed yet; run again later with --attach --build ${number}`);
  if (o.notes) {
    const loc = (await list(`builds/${build.id}/betaBuildLocalizations`)).find(l => l.attributes.locale === 'en-US');
    if (loc) await api(`betaBuildLocalizations/${loc.id}`, 'PATCH', { data: { type: 'betaBuildLocalizations', id: loc.id, attributes: { whatsNew: o.notes } } });
    else await api('betaBuildLocalizations', 'POST', { data: { type: 'betaBuildLocalizations', attributes: { locale: 'en-US', whatsNew: o.notes }, relationships: { build: { data: { type: 'builds', id: build.id } } } } });
  }
  // An internal group set to get every build already has this one; Apple refuses to add it again.
  for (const g of groups) if (g.auto) console.log(`${g.name} gets every build automatically`); else { await api(`betaGroups/${g.id}/relationships/builds`, 'POST', { data: [{ type: 'builds', id: build.id }] }); console.log(`Added to ${g.name}`); }
  if (groups.some(g => g.external)) {
    // Outside testers only get a build Apple has reviewed; a build already in review or approved answers with an error we can ignore.
    try { await api('betaAppReviewSubmissions', 'POST', { data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: build.id } } } } }); console.log('Sent to Apple for beta review (outside testers get it once approved)'); }
    catch (e) { console.log(`Beta review not submitted: ${(e as Error).message}`); }
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error((e as Error).message); process.exit(1); });
