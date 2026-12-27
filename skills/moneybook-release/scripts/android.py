"""Stage four signed APKs in a GitHub draft. The publish request is terminal."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlencode

REPO = 'ppt0919/money-book'
ABIS = ('arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64')


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def credential():
    token = os.getenv('GH_TOKEN')
    if not token:
        result = subprocess.run(
            ['git', 'credential', 'fill'], capture_output=True, text=True, timeout=15,
            input=f'protocol=https\nhost=github.com\npath={REPO}.git\n\n',
            env={**os.environ, 'GIT_TERMINAL_PROMPT': '0', 'GIT_ASKPASS': '/usr/bin/false'})
        token = dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line).get('password')
    require(token and re.fullmatch(r'[-A-Za-z0-9._]+', token), '请配置本仓库的 GitHub 发布凭据')
    return token


def request(path, method='GET', data=None, file=None):
    host = 'uploads.github.com' if file else 'api.github.com'
    args = ['curl', '-q', '--silent', '--show-error', '--config', '-', '--request', method,
            '--connect-timeout', '15', '--max-time', '180', '--write-out', '%{http_code}',
            '-H', 'Accept: application/vnd.github+json', f'https://{host}/repos/{REPO}{path}']
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / 'response'
        if data is not None:
            file = Path(tmp) / 'body'
            file.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
            mime = 'application/json'
        elif file:
            mime = 'application/vnd.android.package-archive' if file.suffix == '.apk' else 'text/plain'
        if file:
            args.extend(['-H', 'Content-Type: '+mime, '--data-binary', '@'+str(file)])
        proc = subprocess.run(args + ['-o', str(out)], text=True, capture_output=True,
                              input=f'header = "Authorization: Bearer {credential()}"\n')
        require(proc.returncode == 0, f'{method} 网络中断，结果未知。停止操作。')
        require(proc.stdout in ('200', '201'), f'{method} {path} HTTP {proc.stdout}')
        return json.loads(out.read_bytes())


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def stage(folder, tag, directory):
    sums = {}
    for abi in ABIS:
        name = f'MoneyBook-{tag}-{abi}.apk'
        package = folder / f'小鳄有余-{tag}-{abi}.apk'
        sums[name] = sha(package)
        require(f'{sums[name]}  ./{package.name}' in (folder / 'SHA256SUMS').read_text().splitlines(),
                f'{package.name} 与构建摘要不符')
        (directory / name).write_bytes(package.read_bytes())
    manifest = directory / 'SHA256SUMS'
    manifest.write_text(''.join(f'{digest}  {name}\n' for name, digest in sums.items()))
    sums[manifest.name] = sha(manifest)
    return sums


def run(action, notes, directory):
    gradle = Path('02-android/app/build.gradle').read_text()
    version = re.search(r'versionName "([\d.]+)"', gradle)[1]
    code = re.search(r'versionCode (\d+)', gradle)[1]
    tag = 'v' + version
    require(notes and len(notes) <= 1500, '请提供不超过 1500 字的发布说明')
    require(f"const APP_VERSION = '{version}'" in Path('01-web/js/app.js').read_text(), '版本不一致')
    subprocess.run(['git', 'diff', '--quiet', 'HEAD', '--', '01-web', '02-android', '04-scripts'], check=True)
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    sums = stage(Path(f'05-apk/{tag}-{code}'), tag, directory)
    require(request('/commits/main')['sha'] == head, '远端 main 与当前提交不同')
    require(not request(f'/git/matching-refs/tags/{tag}'), '版本标签已使用或与已有标签前缀冲突')
    info = dict(tag_name=tag, target_commitish=head, name='小鳄有余 '+tag,
                body=notes, draft=True, prerelease=False)
    matches = [r for r in request('/releases?per_page=100') if r['tag_name'] == tag]
    require(len(matches) == 1 or (not matches and action == 'draft'), '请确认唯一匹配的草稿')
    release = matches[0] if matches else request('/releases', 'POST', data=info)
    path = '/releases/' + str(int(release['id']))

    def check(draft):
        require(all(draft[k] == v for k, v in info.items() if k != 'body') and
                (draft['body'] or '').replace('\r\n', '\n').strip() == notes, '草稿与本次发布内容不同')
        present = set()
        for asset in draft['assets']:
            name = asset['name']
            require(name in sums and name not in present and asset['state'] == 'uploaded' and
                    asset['size'] == (directory / name).stat().st_size and
                    asset.get('digest') == 'sha256:' + sums[name], f'附件不匹配 {name}')
            present.add(name)
        return present

    present = check(release)
    if action == 'draft':
        for name in sums:
            if name not in present:
                request(path + '/assets?' + urlencode({'name': name}), 'POST', file=directory / name)
        require(check(request(path)) == set(sums), '草稿缺少附件')
        print('草稿就绪', release['id'], tag, head, *sums)
        return

    require(present == set(sums), '附件不完整，请先完成草稿')
    # One final write. No follow-up requests or polls.
    result = request(path, 'PATCH', data={**info, 'draft': False, 'make_latest': 'true'})
    print(result['html_url'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['draft', 'publish'])
    parser.add_argument('notes', type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        run(args.action, args.notes.read_text(encoding='utf-8').strip(), Path(tmp))
