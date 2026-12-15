#!/usr/bin/env python3
"""Reproducible native-Desktop baseline for CC-DSH-012-A."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import os
import re
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import time
import traceback
import urllib.request
import zipfile
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright


PLUGIN_ROOT = Path(__file__).resolve().parents[1]
FIXTURE_ROOT = PLUGIN_ROOT / "tests/fixtures/contract-review-012"
TARGET_PLUGIN_ROOT = PLUGIN_ROOT
BASELINE_CLIENT_SHA256 = "d8ee93f4d86a055cf05e9574f10b971e4d607a64c6485835d135a845b916b99d"
LONG_CLAUSE = "第 27 条 · 跨境数据处理与供应商分包人员访问权限和安全事件通知"
SKILL_ROOT = Path(os.environ.get(
    "CC_REVIEW_SKILL_ROOT",
    Path.home() / "Library/Application Support/maoscripts/skills/legal-skills/skills/contract-copilot",
))
EXPECTED_FIXTURES = {
    "source.docx": "f9db673f64d3cadfae0757abbbe640bafbb88c552dbf16d92c6d2326209ec0f8",
    "reviewed.docx": "cb305b17957ce8275ed7737ea5cd3c6a0e52a3b17fefedb2df5ed7d238a13a22",
    "report.docx": "01efb4dd5bf59728cd817b284653d67c8f15e6035e395e2a7ede064782b40c96",
    "plan.json": "b77c6e49b27fd847a89f3e9b21567ecc10d85cebd14f37b0af5381459689d95f",
    "session-template.json": "7a6bd13ea19006ff8ddc6fb2d9c9177c527a5283f3ccbd9817efb87a4450c1ce",
}
REFERENCE = {
    "1230x820": {"detailY": 69, "detailHeight": 561, "firstChoiceY": 683},
    "1000x820": {"detailY": 127, "detailHeight": 503, "firstChoiceY": 683},
    "1000x620": {"detailY": 120, "detailHeight": 343, "firstChoiceY": 507},
    "460x620": {"detailY": 158, "detailHeight": 305, "firstChoiceY": 507},
}
REGION = '[aria-label="Contract Copilot 审查工作台"]'


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def output_directory(raw: str) -> Path:
    path = Path(raw).expanduser()
    if not path.is_absolute() or path.exists() or path.is_symlink():
        raise ValueError(f"output must be an absolute new path: {raw}")
    if not path.is_relative_to(Path("/private/tmp")):
        raise ValueError("output must stay inside /private/tmp")
    path.mkdir(mode=0o700)
    return path


def ensure_client(candidate: bool = False) -> Path:
    client = TARGET_PLUGIN_ROOT / "lib/client.js"
    package = json.loads((TARGET_PLUGIN_ROOT / "package.json").read_text())
    if not candidate and package.get("version") != "0.5.9":
        raise RuntimeError("CC-DSH-012-A baseline requires the 0.5.9 plugin package")
    if not client.is_file():
        raise RuntimeError("build the selected plugin before running the replay")
    if not candidate and sha(client) != BASELINE_CLIENT_SHA256:
        raise RuntimeError("0.5.9 baseline client SHA-256 mismatch")
    return client


def verify_fixtures() -> dict:
    actual = {name: sha(FIXTURE_ROOT / name) for name in EXPECTED_FIXTURES}
    if actual != EXPECTED_FIXTURES:
        raise RuntimeError(f"fixture hash mismatch: {actual}")
    document_bytes = shutil.which("python3")
    if shutil.which("python3") is None:
        raise RuntimeError("python3 is required")
    return actual


def xml_escaped(text: str) -> str:
    return "".join(f"&#{ord(char)};" for char in text)


def create_comment_matrix_docx(source: Path, target: Path) -> None:
    with zipfile.ZipFile(source) as archive:
        entries = {item.filename: archive.read(item.filename) for item in archive.infolist()}
    comments = entries["word/comments.xml"].decode("utf-8")
    document = entries["word/document.xml"].decode("utf-8")
    reference = '<w:commentReference w:id="0"/>'
    reference_index = document.index(reference)
    run_start = document.rindex("<w:r", 0, reference_index)
    run_end = document.index("</w:r>", reference_index) + len("</w:r>")
    same_paragraph = (
        '<w:commentRangeStart w:id="90"/><w:commentRangeEnd w:id="90"/>'
        '<w:r w:rsidR="9F71A48F"><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr>'
        '<w:commentReference w:id="90"/></w:r>'
    )
    document = document[:run_end] + same_paragraph + document[run_end:]
    body_text = xml_escaped("乙方负责软件交付、部署及实施支持。")
    body_run = f"<w:t>{body_text}</w:t>"
    if document.count(body_run) != 1:
        raise RuntimeError(f"external comment anchor is ambiguous: {document.count(body_run)}")
    external_run = (
        '<w:commentRangeStart w:id="91"/><w:commentRangeEnd w:id="91"/>'
        + '<w:r w:rsidR="9F71A48F"><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr>'
        + '<w:commentReference w:id="91"/></w:r>'
    )
    body_run_end = document.index("</w:r>", document.index(body_run)) + len("</w:r>")
    document = document[:body_run_end] + external_run + document[body_run_end:]
    comment = (
        '<w:comment w:id="{id}" w:author="合成审查人｜合成机构" w:date="2026-12-12T16:00:00+08:00" w:initials="">'
        '<w:p><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>'
        '<w:r><w:rPr><w:color w:val="000000"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>'
        "<w:t>{text}</w:t></w:r></w:p></w:comment>"
    )
    additions = (
        comment.format(id=90, text="同段第二条合成批注")
        + comment.format(id=91, text="外部未关联合成批注")
    )
    comments = comments.replace("</w:comments>", additions + "</w:comments>")
    entries["word/comments.xml"] = comments.encode("utf-8")
    entries["word/document.xml"] = document.encode("utf-8")
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries.items():
            archive.writestr(name, data)


def prepare_fixture(output: Path, comment_matrix: bool = False, long_clause: bool = False) -> tuple[Path, dict]:
    fixture = output / "fixture"
    fixture.mkdir(mode=0o700)
    hashes = verify_fixtures()
    for name in EXPECTED_FIXTURES:
        shutil.copyfile(FIXTURE_ROOT / name, fixture / name)
    session = json.loads((fixture / "session-template.json").read_text())
    session["contractPath"] = str(fixture / "source.docx")
    session["contractKey"] = str(fixture / "source.docx")
    session["planPath"] = str(fixture / "plan.json")
    session["draft"]["reviewedDocx"] = str(fixture / "reviewed.docx")
    session["draft"]["reportDocx"] = str(fixture / "report.docx")
    source_hash = sha(fixture / "source.docx")
    plan_hash = sha(fixture / "plan.json")
    if session.get("preflight", {}).get("sourceHash") != source_hash:
        raise RuntimeError("session source hash differs from fixture")
    if session.get("planReview", {}).get("sourcePlanHash") != plan_hash:
        raise RuntimeError("session plan hash differs from fixture")
    if session.get("draft", {}).get("sourcePlanHash") != plan_hash:
        raise RuntimeError("draft plan hash differs from fixture")
    if session.get("draft", {}).get("hashes") != {
        "reviewed": hashes["reviewed.docx"],
        "report": hashes["report.docx"],
    }:
        raise RuntimeError("session draft hashes differ from fixture")
    save(fixture / "sample-a.json", session)
    long_name = "验收样稿：软件采购、实施部署、数据迁移、培训交接与售后服务合同（综合项目交付版，供合成基准核对）"
    plan = json.loads((fixture / "plan.json").read_text())

    report_plan = json.loads(json.dumps(plan))
    report_finding = dict(report_plan["findings"][2])
    report_finding.update({
        "id": "R004",
        "risk": "全文事项：无落点但需业务确认",
        "title": "全文事项：无落点但需业务确认",
        "description": "该事项不对应单一正文落点，只进入意见书供业务确认。",
        "severity": "P2",
        "risk_level": "P2",
        "action": "report-only",
        "target_text": "",
        "replacement_text": "",
        "clause": "全文事项",
        "suggestion": "在意见书中列出待业务确认的全文口径。",
        "comment": "全文事项不需要正文修订。",
        "force_edit": False,
    })
    if long_clause:
        report_finding["clause"] = LONG_CLAUSE
    report_plan["findings"].append(report_finding)
    report_plan["summary"]["key_recommendations"].append(report_finding["title"])
    save(fixture / "plan-report-only.json", report_plan)
    report_hash = sha(fixture / "plan-report-only.json")
    report_session = json.loads(json.dumps(session))
    report_session.update({
        "id": "report-only-fixture",
        "contractName": long_name,
        "planPath": str(fixture / "plan-report-only.json"),
        "state": "plan_ready",
    })
    report_session["planReview"].update({
        "sourcePlanHash": report_hash,
        "sourceFindings": report_plan["findings"],
        "history": [{"kind": "plan-generated", "at": "2026-12-12T04:20:00.000Z", "planHash": report_hash}],
    })
    report_session["draft"].update({
        "id": "report-only-draft",
        "sourcePlanHash": report_hash,
        "stats": {"applied": 3, "failed": 0, "skipped": 0, "reportOnly": 1},
    })
    report_session["findingEvidence"]["sourcePlanHash"] = report_hash
    save(fixture / "report-only-fixture.json", report_session)

    partial_session = json.loads(json.dumps(session))
    partial_session.update({
        "id": "partial-fixture",
        "contractName": "部分失败样稿：软件采购与实施合同",
        "state": "plan_ready",
    })
    partial_session["draft"].update({
        "id": "partial-draft",
        "status": "partial",
        "message": "合成部分失败：第 3 项修订未写入，需补齐后重试。",
        "stats": {"applied": 2, "failed": 1, "skipped": 0, "reportOnly": 0},
    })
    save(fixture / "partial-fixture.json", partial_session)

    delivered_session = json.loads(json.dumps(session))
    approved_hash = hashlib.sha256(f"approved:{plan_hash}".encode()).hexdigest()
    decided_at = "2026-12-12T04:30:00.000Z"
    decisions = {
        finding["id"]: {
            "findingId": finding["id"], "disposition": "accept", "severity": finding["severity"],
            "decidedAt": decided_at, "decidedBy": "workbench-user",
        }
        for finding in plan["findings"]
    }
    approved_history = [
        *delivered_session["planReview"]["history"],
        {
            "at": decided_at, "kind": "plan-approved", "sourcePlanHash": plan_hash,
            "approvedPlanHash": approved_hash, "decisions": list(decisions.values()),
        },
    ]
    delivered_session.update({
        "id": "delivered-fixture",
        "contractName": long_name,
        "state": "delivered",
        "outputs": {
            "reviewedDocx": str(fixture / "reviewed.docx"),
            "reportDocx": str(fixture / "report.docx"),
            "stats": {"applied": 3, "failed": 0, "skipped": 0, "reportOnly": 0},
            "hashes": session["draft"]["hashes"],
        },
    })
    delivered_session["planReview"].update({
        "status": "approved", "decisions": decisions, "approvedPlanHash": approved_hash,
        "history": approved_history,
    })
    save(fixture / "delivered-fixture.json", delivered_session)
    (fixture / "session-template.json").rename(fixture / "session-template.template")
    if comment_matrix:
        create_comment_matrix_docx(fixture / "reviewed.docx", fixture / "reviewed.docx")
        reviewed_hash = sha(fixture / "reviewed.docx")
        session["draft"]["hashes"]["reviewed"] = reviewed_hash
        save(fixture / "sample-a.json", session)
        for name in ("report-only-fixture.json", "partial-fixture.json", "delivered-fixture.json"):
            path = fixture / name
            record = json.loads(path.read_text())
            record["draft"]["hashes"]["reviewed"] = reviewed_hash
            save(path, record)
    return fixture, session


def prepare_side(output: Path, name: str, fixture: Path) -> Path:
    side = output / name
    side.mkdir(mode=0o700)
    for directory in ("electron-user-data", "process-home", "workspace"):
        (side / directory).mkdir(mode=0o700)
    dsh_home = side / "dsh-home"
    profile = dsh_home / "profiles/desktop"
    profile.mkdir(parents=True, mode=0o700)
    sessions = side / "sessions"
    sessions.mkdir(mode=0o700)
    shutil.copyfile(fixture / "sample-a.json", sessions / "sample-a.json")
    for name in ("report-only-fixture.json", "partial-fixture.json", "delivered-fixture.json"):
        shutil.copyfile(fixture / name, sessions / name)
    plugin_name = "@cat-xierluo/dsh-contract-copilot"
    plugin_link = profile / "node_modules" / plugin_name
    plugin_link.parent.mkdir(parents=True, exist_ok=True)
    plugin_link.symlink_to(TARGET_PLUGIN_ROOT, target_is_directory=True)
    (profile / "package.json").write_text(json.dumps({
        "name": "contract-review-012-a",
        "private": True,
        "dependencies": {plugin_name: "link:" + str(TARGET_PLUGIN_ROOT)},
        "dsh": {"profile": {"bundles": [
            "@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", plugin_name,
        ]}},
    }, ensure_ascii=False, indent=2) + "\n")
    (profile / "pnpm-workspace.yaml").write_text("packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n")
    patch = [
        {"id": "contract-copilot", "config": {
            "skillRoot": str(SKILL_ROOT),
            "sessionsDir": str(sessions),
            "pythonExecutable": shutil.which("python3") or "python3",
            "injectProgress": False,
        }},
        *[{"id": name, "disabled": True} for name in (
            "llm-deepseek", "llm-deepseek-account", "llm-pi-ai", "session-title-llm",
        )],
        {"id": "workspace-controller", "config": {"documentsDirectory": str(side / "workspace")}},
    ]
    (profile / "cordis.patch.yml").write_text(json.dumps(patch, ensure_ascii=False, indent=2) + "\n")
    (profile / "cordis.yml").write_text("[]\n")
    (dsh_home / "cordis.yml").write_text("[]\n")
    (dsh_home / "cordis.patch.yml").write_text("[]\n")
    return side


def listener(port: int) -> list[str]:
    result = subprocess.run(["lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN", "-Fn"], capture_output=True, text=True)
    return [line for line in result.stdout.splitlines() if line.startswith(("p", "n"))]


def launch(side: Path, executable: Path) -> tuple[subprocess.Popen, int]:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    environment = {key: os.environ[key] for key in ("PATH", "LANG", "LC_ALL", "TMPDIR") if key in os.environ}
    environment.update({
        "HOME": str(side / "process-home"),
        "DSH_HOME": str(side / "dsh-home"),
        "DSH_TELEMETRY_DISABLED": "1",
        "PYTHONNOUSERSITE": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "DSH_AGENTS_HOME": str(side / "process-home/.agents"),
        "NO_PROXY": "*",
        "no_proxy": "*",
    })
    command = [str(executable), f"--user-data-dir={side / 'electron-user-data'}",
               f"--remote-debugging-port={port}", "--remote-debugging-address=127.0.0.1"]
    with (side / "native.log").open("ab") as log:
        process = subprocess.Popen(command, env=environment, cwd=side, start_new_session=True,
                                   stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
    try:
        (side / "owned.json").write_text(json.dumps({"pid": process.pid, "port": port}) + "\n")
        deadline = time.monotonic() + 35
        while time.monotonic() < deadline and process.poll() is None:
            found = listener(port)
            if found:
                if found != [f"p{process.pid}", f"n127.0.0.1:{port}"]:
                    raise RuntimeError(f"debug listener ownership check failed: {found}")
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=1) as response:
                    pages = json.load(response)
                targets = [page for page in pages if page.get("type") == "page"
                           and page.get("url", "").startswith("dsh-app://app/")]
                if len(targets) == 1:
                    return process, port
                if len(targets) > 1:
                    raise RuntimeError("multiple isolated Desktop renderers")
            time.sleep(.3)
        raise RuntimeError(f"isolated Desktop did not start: rc={process.poll()}")
    except BaseException:
        stop(process, port)
        raise


def group_members(pgid: int) -> list[int]:
    rows = subprocess.check_output(["ps", "-axo", "pid=,pgid=,stat="], text=True)
    return [int(pid) for pid, group, state in (line.split(None, 2) for line in rows.splitlines())
            if int(group) == pgid and not state.startswith("Z")]


def stop(process: subprocess.Popen, port: int) -> None:
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=12)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=8)
    for _ in range(40):
        if not listener(port) and not group_members(process.pid):
            return
        time.sleep(.25)
    if group_members(process.pid):
        os.killpg(process.pid, signal.SIGKILL)
        for _ in range(20):
            if not listener(port) and not group_members(process.pid):
                return
            time.sleep(.25)
    raise RuntimeError(f"owned process group or listener remains active: {process.pid}/{port}")


def connect(browser, port: int):
    version = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=3))
    parsed = urlparse(version["webSocketDebuggerUrl"])
    if parsed.hostname != "127.0.0.1" or parsed.port != port or not parsed.path.startswith("/devtools/browser/"):
        raise RuntimeError("unexpected browser debugger endpoint")
    return browser.chromium.connect_over_cdp(version["webSocketDebuggerUrl"])


def open_workbench(page, record_id: str = "sample-a") -> None:
    page.wait_for_load_state("domcontentloaded")
    later = page.get_by_role("button", name="稍后配置", exact=True)
    if later.count() == 1 and later.is_visible():
        later.click(timeout=5000)
    entry = page.get_by_role("button", name="合同审查", exact=True).first
    entry.click(timeout=23000)
    page.locator(REGION).wait_for(timeout=10000)
    record = page.locator(f'[data-record-id="{record_id}"]').first
    if not record.is_visible():
        click_locator(page.get_by_role("button", name="审查记录", exact=True).first)
    for fixture_id in ("sample-a", "report-only-fixture", "partial-fixture", "delivered-fixture"):
        page.locator(f'[data-record-id="{fixture_id}"]').first.wait_for(state="visible", timeout=5000)
    record.click(timeout=5000)
    page.locator('.ccp-docx-word ins').first.wait_for(timeout=30000)
    page.locator('[data-review-finding="R001"]').wait_for(timeout=15000)
    title = page.locator(".ccp-title").inner_text()
    if "软件采购" not in title:
        raise RuntimeError(f"baseline record is not active: {title}")
    if page.locator(".ccp-detail").get_attribute("data-review-finding") != "R001":
        raise RuntimeError("baseline first finding is not active")


def bind_runtime(page, client: Path, cdp, record_id: str = "sample-a") -> dict:
    script_ids: list[str] = []
    cdp.on("Debugger.scriptParsed", lambda event: script_ids.append(event["scriptId"])
           if event.get("url", "").startswith("dsh-app://app/plugins/") else None)
    cdp.send("Debugger.enable")
    disk = client.read_bytes()
    module = disk.decode().split("//# sourceMappingURL=")[0].strip()
    page.reload(wait_until="domcontentloaded")
    open_workbench(page, record_id)
    found = set()
    marker = 'window.__ModuleLoader__.load({\n\tid: "@cat-xierluo/dsh-contract-copilot",'
    for script_id in script_ids:
        try:
            source = cdp.send("Debugger.getScriptSource", {"scriptId": script_id})["scriptSource"]
        except Exception:
            continue
        if marker in source:
            if source.count(marker) != 1:
                raise RuntimeError("contract client module marker is ambiguous")
            start = source.index(marker)
            found.add(source[start:source.index("\n});", start) + 4])
    if found != {module}:
        raise RuntimeError(f"served client identity mismatch: found={len(found)} expected={len(module)}")
    return {"file": sha(client), "runtimeEqualsDisk": True, "module": hashlib.sha256(module.encode()).hexdigest()}


def wait_stable(page, target_width: int) -> None:
    page.wait_for_function(f"""width => {{
      const region = document.querySelector({REGION!r});
      return region && Math.abs(region.getBoundingClientRect().width - width) < 1;
    }}""", arg=target_width)
    page.evaluate("async () => { await document.fonts.ready; await new Promise(requestAnimationFrame) }")
    page.wait_for_timeout(400)
    page.wait_for_function(f"""width => {{
      const region = document.querySelector({REGION!r});
      return region && Math.abs(region.getBoundingClientRect().width - width) < 1;
    }}""", arg=target_width)


def set_plugin_size(page, cdp, width: int, height: int) -> None:
    extra = 0
    for _ in range(5):
        cdp.send("Emulation.setDeviceMetricsOverride", {
            "width": width + extra, "height": height, "deviceScaleFactor": 1, "mobile": False,
        })
        deadline = time.monotonic() + 10
        actual = None
        while time.monotonic() < deadline:
            page.wait_for_timeout(250)
            actual = page.locator(REGION).bounding_box()["width"]
            if actual is not None and abs(actual - width) < 1:
                wait_stable(page, width)
                return
        extra += round(width - actual)
    raise RuntimeError(f"cannot set plugin area to {width}: {page.locator(REGION).bounding_box()}")


def set_plugin_size_exact(page, cdp, width: float, height: int) -> None:
    current = page.evaluate("() => innerWidth")
    offset = page.locator(REGION).bounding_box()["width"] - current
    viewport_width = math.ceil(width - offset)
    cdp.send("Emulation.setDeviceMetricsOverride", {
        "width": viewport_width, "height": height, "deviceScaleFactor": 1, "mobile": False,
    })
    deadline = time.monotonic() + 8
    actual = None
    while time.monotonic() < deadline:
        page.wait_for_timeout(250)
        actual = page.locator(REGION).bounding_box()["width"]
        if actual is not None and abs(actual - width) <= .75:
            wait_stable(page, int(width))
            return
    raise RuntimeError(f"cannot set exact plugin area to {width}: last={actual}")


def measure(page) -> dict:
    return page.evaluate(r"""() => {
      const region = document.querySelector('[aria-label="Contract Copilot 审查工作台"]');
      const box = selector => {
        const node = document.querySelector(selector);
        if (!node || !node.getClientRects().length) return null;
        const rect = node.getBoundingClientRect();
        return {x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom};
      };
      const visible = (node, parent) => {
        if (!node || !parent) return false;
        const a = node.getBoundingClientRect();
        const b = parent.getBoundingClientRect();
        return a.width > 0 && a.height > 0 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
      };
      const detail = box('.ccp-detail');
      const title = box('.ccp-detail h2');
      const controls = [...document.querySelectorAll('.ccp-choice')].map(node => {
        const rect = node.getBoundingClientRect();
        const center = rect.y + rect.height / 2;
        const points = [rect.y + 2, center, rect.bottom - 2].map(value => document.elementFromPoint(rect.x + rect.width / 2, value));
        return {y: rect.y, height: rect.height, topHit: node.contains(points[0]), centerHit: node.contains(points[1]), bottomHit: node.contains(points[2])};
      });
      return {
        region: box('[aria-label="Contract Copilot 审查工作台"]'),
        header: box('.ccp-head'),
        toolbar: box('.ccp-toolbar'),
        picker: box('.ccp-picker'),
        readerToolbar: (() => {
          const node = document.querySelector('.ccp-reader-host > section > div:first-child');
          if (!node || !node.getClientRects().length) return null;
          const rect = node.getBoundingClientRect();
          return {x: rect.x, y: rect.y, width: rect.width, height: rect.height,
                  horizontalClip: node.scrollWidth - node.clientWidth};
        })(),
        riskIndex: (() => {
          const node = document.querySelector('.ccp-index');
          if (!node || !node.getClientRects().length) return null;
          const rect = node.getBoundingClientRect();
          return {x: rect.x, y: rect.y, width: rect.width, height: rect.height};
        })(),
        desk: box('.ccp-desk'),
        detail,
        currentClause: document.querySelector('.ccp-clause')?.textContent ?? null,
        currentTitle: document.querySelector('.ccp-detail h2')?.textContent ?? null,
        severity: document.querySelector('.ccp-detail .ccp-tone')?.textContent ?? null,
        headerTitle: box('.ccp-title'),
        headerTitleText: document.querySelector('.ccp-title')?.textContent ?? null,
        recordIdentity: box('.ccp-record-identity'),
        recordIdentityText: document.querySelector('.ccp-record-identity')?.textContent ?? null,
        titleVisibleInDetail: visible(document.querySelector('.ccp-detail h2'), document.querySelector('.ccp-detail')),
        documentBodyFont: getComputedStyle(document.querySelector('.ccp-docx-word p') ?? document.body).fontSize,
        reviewBodyFont: getComputedStyle(document.querySelector('.ccp-detail p') ?? document.body).fontSize,
        actions: box('.ccp-actions'),
        choices: controls,
        overflow: region ? region.scrollWidth - region.clientWidth : null,
        documentScroll: box('[data-review-scroll]'),
      };
    }""")


def with_reference(measured: dict, size: str) -> dict:
    detail = measured.get("detail") or {}
    choices = measured.get("choices") or []
    first_choice = choices[0].get("y") if choices else None
    reference = REFERENCE[size]
    measured["reference"] = reference
    measured["deltaFromReference"] = {
        "detailY": detail.get("y", 0) - reference["detailY"],
        "detailHeight": detail.get("height", 0) - reference["detailHeight"],
        "firstChoiceY": first_choice - reference["firstChoiceY"] if first_choice is not None else None,
    }
    return measured


def capture(page, cdp, path: Path) -> None:
    page.wait_for_timeout(350)
    region = page.locator(REGION).bounding_box()
    if not region:
        raise RuntimeError("plugin region disappeared before capture")
    screenshot = cdp.send("Page.captureScreenshot", {"format": "png", "clip": {
        **region, "scale": 1,
    }})
    path.write_bytes(base64.b64decode(screenshot["data"]))


def click_locator(locator) -> None:
    locator.scroll_into_view_if_needed(timeout=5000)
    box = locator.bounding_box()
    if not box or box["width"] <= 0 or box["height"] <= 0:
        raise RuntimeError("zero-size click target")
    hit = locator.evaluate("""node => {
      const rect = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }""")
    if not hit:
        raise RuntimeError("click target center is occluded")
    locator.click(timeout=5000)


def real_click(page, selector: str) -> None:
    click_locator(page.locator(selector).first)


def await_current(page, finding_id: str) -> None:
    page.wait_for_function("""id => {
      const current = document.querySelector('[data-current-clause]');
      const detail = document.querySelector('.ccp-detail');
      return current && detail?.dataset.reviewFinding === id &&
        current.getBoundingClientRect().top >= detail.getBoundingClientRect().top - 1 &&
        current.getBoundingClientRect().bottom <= detail.getBoundingClientRect().bottom + 1;
    }""", arg=finding_id)


def verify_picker(page, width: int, finding_id: str, clause_prefix: str) -> dict:
    select = page.locator('#ccp-panel-operations .ccp-picker select:visible').first
    select.wait_for(timeout=7000)
    data = select.evaluate("""node => {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const option = node.selectedOptions[0];
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const prefix = (option?.textContent ?? '').split('·')[0].trim();
      return {width: rect.width, height: rect.height, value: node.value,
              selectedText: option?.textContent?.trim() ?? '', prefix,
              prefixTextWidth: context.measureText(prefix).width,
              left: rect.left, right: rect.right, overflow: node.scrollWidth - node.clientWidth};
    }""")
    pane = page.locator('#ccp-panel-operations').bounding_box()
    if (data['value'] != finding_id or not data['selectedText'].startswith(clause_prefix)
            or data['width'] < data['prefixTextWidth'] + 24
            or data['left'] < pane['x'] - 1 or data['right'] > pane['x'] + pane['width'] + 1):
        raise RuntimeError(f"{width}px picker text is clipped or not in review pane: {data}")
    return data


def final_layout_checks(page, cdp, output: Path) -> dict:
    result = {}
    for width in (841, 1000):
        set_plugin_size(page, cdp, width, 820)
        picker = page.locator('#ccp-panel-operations .ccp-picker select:visible').first
        picker.select_option('R001')
        page.locator('[data-review-finding="R001"]').wait_for()
        first = verify_picker(page, width, 'R001', '第 4 条')
        picker.select_option('R004')
        page.locator('[data-review-finding="R004"]').wait_for()
        long_value = verify_picker(page, width, 'R004', '第 27 条')
        if LONG_CLAUSE not in long_value['selectedText']:
            raise RuntimeError(f"{width}px long clause lost from picker option: {long_value}")
        picker.select_option('R001')
        page.locator('[data-review-finding="R001"]').wait_for()
        result[str(width)] = {'short': first, 'long': long_value, 'layout': measure(page)}
        capture(page, cdp, output / f'final-layout-{width}.png')

    set_plugin_size(page, cdp, 1230, 820)
    more = page.locator('.ccp-reader-more').first
    click_locator(more.locator('summary'))
    if not more.evaluate('node => node.open'):
        raise RuntimeError('reading menu did not open')
    more.locator('summary').focus()
    page.keyboard.press('Escape')
    page.wait_for_timeout(150)
    result['escape'] = {'menuOpen': more.evaluate('node => node.open'),
                        'workbenchVisible': page.locator(REGION).is_visible(),
                        'focusReturned': more.locator('summary').evaluate('node => document.activeElement === node')}
    if result['escape']['menuOpen'] or not result['escape']['workbenchVisible'] or not result['escape']['focusReturned']:
        raise RuntimeError(f"Escape did not close only the reading menu: {result['escape']}")

    set_plugin_size(page, cdp, 460, 620)
    click_locator(page.locator('#ccp-tab-operations'))
    before = page.locator('.ccp-detail').get_attribute('data-review-finding')
    tools = page.locator('#ccp-panel-operations .ccp-desk-nav').get_by_role('button', name='稿件与设置', exact=True)
    click_locator(tools)
    page.locator('.ccp-review-tools').wait_for()
    downloads = page.locator('.ccp-review-tools a:visible')
    files = downloads.evaluate_all("nodes => nodes.map(node => ({text: node.textContent.trim(), href: node.getAttribute('href')}))")
    if not any('修订稿' in item['text'] for item in files) or not any('意见书' in item['text'] for item in files):
        raise RuntimeError(f"narrow pending draft links unavailable: {files}")
    back = page.locator('#ccp-panel-operations .ccp-desk-nav').get_by_role('button', name='返回审查项', exact=True)
    click_locator(back)
    page.locator(f'[data-review-finding="{before}"]').wait_for()
    after = page.locator('.ccp-detail').get_attribute('data-review-finding')
    click_locator(page.locator('#ccp-tab-document'))
    comment_buttons = page.locator('#ccp-panel-document button:visible').filter(has_text=re.compile(r'^(批注（\d+）|收起批注)$'))
    result['narrow'] = {'activeBefore': before, 'activeAfter': after, 'downloads': files,
                        'visibleCommentButtons': comment_buttons.count(),
                        'documentTabSelected': page.locator('#ccp-tab-document').get_attribute('aria-selected')}
    if before != after or comment_buttons.count() != 1 or result['narrow']['documentTabSelected'] != 'true':
        raise RuntimeError(f"narrow review/document continuity failed: {result['narrow']}")
    capture(page, cdp, output / 'final-layout-460-document.png')
    return result


def run_side(side: Path, executable: Path, mode: str, client: Path, output: Path, candidate: bool = False) -> dict:
    process, port = launch(side, executable)
    receipt: dict = {"mode": mode, "side": side.name, "exit": "running"}
    page = None
    browser = None
    try:
        with sync_playwright() as playwright:
            try:
                browser = connect(playwright, port)
                pages = [candidate for context in browser.contexts for candidate in context.pages
                         if candidate.url.startswith("dsh-app://app/")]
                if len(pages) != 1:
                    raise RuntimeError(f"expected one workspace renderer, got {len(pages)}")
                page = pages[0]
                page.set_default_timeout(7000)
                cdp = page.context.new_cdp_session(page)
                record_id = "report-only-fixture" if candidate else "sample-a"
                open_workbench(page, record_id)
                capture(page, cdp, output / "pre-bundle.png")
                receipt["bundle"] = bind_runtime(page, client, cdp, record_id)
                if mode.endswith('final-layout'):
                    receipt['finalLayout'] = final_layout_checks(page, cdp, output)
                    receipt['exit'] = 0
                    browser.close()
                    browser = None
                    return receipt
                if mode.endswith("comment-matrix"):
                    set_plugin_size(page, cdp, 841, 820)
                    toolbar = measure(page)
                    receipt["toolbar841"] = toolbar
                    if toolbar["region"]["width"] != 841 or toolbar["overflow"]:
                        raise RuntimeError(f"841px plugin overflow: {toolbar['region']} overflow={toolbar['overflow']}")
                    if not toolbar["headerTitle"]:
                        raise RuntimeError(f"long title is not visible: {toolbar}")
                    if toolbar["readerToolbar"]["horizontalClip"]:
                        raise RuntimeError(f"841px reader toolbar clips: {toolbar['readerToolbar']}")
                    if len(toolbar["choices"]) != 4 or not all(
                        item["topHit"] and item["centerHit"] and item["bottomHit"] for item in toolbar["choices"]
                    ):
                        raise RuntimeError(f"841px decisions clipped: {toolbar['choices']}")
                    capture(page, cdp, output / "long-title-841.png")
                    linked_paragraph = page.locator(".ccp-docx-word p").filter(has_text="生产环境上线").first
                    linked_marker = linked_paragraph.locator('[aria-label="查看这条批注"]').first
                    click_locator(linked_marker)
                    page.locator("[data-review-comments]").first.wait_for(timeout=7000)
                    page.wait_for_timeout(300)
                    receipt["sameParagraph"] = page.evaluate(r"""() => {
                      const root = document.querySelector('[data-review-comments]');
                      const same = root?.querySelector('.ccp-same-paragraph');
                      const others = root?.querySelector('.ccp-all-comments');
                      return {
                        relation: root?.dataset.commentRelation,
                        activeFinding: document.querySelector('.ccp-detail')?.dataset.reviewFinding,
                        comments: root?.querySelectorAll('[data-cc-comment-entry]').length,
                        selectedText: root?.querySelector('.ccp-selected-comment')?.textContent.trim(),
                        sameParagraphExists: Boolean(same),
                        sameParagraphSummary: same?.querySelector('summary')?.textContent.trim(),
                        sameParagraphOpen: same?.open ?? false,
                        sameParagraphVisibleEntries: same?.querySelectorAll('[data-cc-comment-entry]').length,
                        otherGroupsOpen: Boolean(others?.open),
                        decisionChoices: [...document.querySelectorAll('.ccp-choice')].filter(node => node.getClientRects().length).length,
                      };
                    }""")
                    if receipt["sameParagraph"]["relation"] != "current" or receipt["sameParagraph"]["activeFinding"] != "R001":
                        raise RuntimeError(f"linked comment changed decision context: {receipt['sameParagraph']}")
                    if receipt["sameParagraph"]["comments"] != 5 or receipt["sameParagraph"]["decisionChoices"] != 4:
                        raise RuntimeError(f"same-paragraph group lacks comments or decisions: {receipt['sameParagraph']}")
                    if not receipt["sameParagraph"]["sameParagraphExists"] or receipt["sameParagraph"]["sameParagraphVisibleEntries"] != 1:
                        raise RuntimeError(f"same-paragraph group did not expand: {receipt['sameParagraph']}")
                    if receipt["sameParagraph"]["otherGroupsOpen"]:
                        raise RuntimeError("other paragraph groups were not collapsed")
                    real_click(page, ".ccp-same-paragraph > summary")
                    page.wait_for_timeout(200)
                    receipt["sameParagraph"]["expandedAfterClick"] = page.locator(".ccp-same-paragraph[open]").count()
                    if receipt["sameParagraph"]["expandedAfterClick"] != 1:
                        raise RuntimeError("same-paragraph details did not expand after click")
                    external_paragraph = page.locator(".ccp-docx-word p").filter(has_text="乙方负责软件交付").first
                    external_marker = external_paragraph.locator('[aria-label="查看这条批注"]').first
                    click_locator(external_marker)
                    page.wait_for_timeout(300)
                    receipt["externalComment"] = page.evaluate(r"""() => {
                      const root = document.querySelector('[data-review-comments]');
                      return {
                        relation: root?.dataset.commentRelation,
                        caption: root?.querySelector('.ccp-comment-caption')?.textContent.trim(),
                        activeFinding: document.querySelector('.ccp-detail')?.dataset.reviewFinding,
                        selectedText: root?.querySelector('.ccp-selected-comment')?.textContent.trim(),
                        decisionChoices: [...document.querySelectorAll('.ccp-choice')].filter(node => node.getClientRects().length).length,
                      };
                    }""")
                    receipt["externalBodyMarker"] = receipt["externalComment"]
                    if receipt["externalComment"]["activeFinding"] != "R001" or receipt["externalComment"]["decisionChoices"] != 4:
                        raise RuntimeError(f"external comment changed current finding: {receipt['externalComment']}")
                    if receipt["externalComment"]["relation"] != "reading" or "外部未关联合成批注" not in receipt["externalComment"]["selectedText"] or receipt["externalComment"]["caption"] != "批注阅读 · 未切换当前审查项":
                        raise RuntimeError(f"external comment was not marked reading-only: {receipt['externalComment']}")
                    capture(page, cdp, output / "comment-matrix-841.png")
                    click_locator(page.get_by_role("button", name="审查记录", exact=True).first)
                    record_row = page.locator('[data-record-id="report-only-fixture"]').first
                    record_row.wait_for(timeout=7000)
                    receipt["recordIdentity"] = record_row.locator(".ccp-record-identity").inner_text()
                    receipt["recordTitle"] = record_row.locator(".ccp-record-name").get_attribute("title")
                    expected_identity = f"{record_id[:8]}…{record_id[-4:]}"
                    if expected_identity not in receipt["recordIdentity"] or receipt["recordTitle"] != f"{toolbar['headerTitleText']} · {record_id}":
                        raise RuntimeError(f"record short identity or full title mismatch: {receipt}")
                    capture(page, cdp, output / "record-identity-841.png")
                    receipt["exit"] = 0
                    if browser:
                        browser.close()
                        browser = None
                    return receipt
                if mode.endswith("boundaries"):
                    set_plugin_size(page, cdp, 1230, 820)
                    for target, name in ((1159.0, "exact-boundary-1159"), (1160.0, "exact-boundary-1160")):
                        set_plugin_size_exact(page, cdp, target, 820)
                        measured = measure(page)
                        measured["actualPluginWidth"] = page.locator(REGION).bounding_box()["width"]
                        measured["active"] = page.locator(".ccp-detail").get_attribute("data-review-finding")
                        measured["riskIndexVisible"] = measured["riskIndex"] is not None
                        measured["pickerVisible"] = measured["picker"] is not None
                        crossed = measured["actualPluginWidth"] >= 1160
                        if crossed == (target < 1160):
                            raise RuntimeError(f"{name} plugin width mismatch: {measured['actualPluginWidth']}")
                        if measured["riskIndexVisible"] == (target < 1160):
                            raise RuntimeError(f"{name} risk-index breakpoint mismatch: {measured['riskIndex']}")
                        if measured["pickerVisible"] == (target >= 1160):
                            raise RuntimeError(f"{name} picker breakpoint mismatch: {measured['picker']}")
                        if measured["overflow"]:
                            raise RuntimeError(f"{name} overflow: {measured['overflow']}")
                        capture(page, cdp, output / f"{name}.png")
                        receipt[name] = measured
                    set_plugin_size(page, cdp, 1000, 820)
                    summary = page.locator(".ccp-reader-more > summary").first
                    summary.scroll_into_view_if_needed(timeout=5000)
                    summary.click(timeout=5000)
                    page.locator(".ccp-reader-menu").first.wait_for(timeout=5000)
                    menu_checks = []
                    for text in ("Word 版式", "下载 Word", "原版大小", "文字版"):
                        item = page.locator(".ccp-reader-menu :is(button,a)").filter(has_text=text).first
                        hit = item.evaluate("""node => {
                          const rect = node.getBoundingClientRect();
                          return rect.width > 0 && rect.height > 0 &&
                            node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
                        }""")
                        menu_checks.append({"label": text, "hit": hit})
                    receipt["readerMore"] = {
                        "toolbar": measure(page)["readerToolbar"],
                        "overflow": page.locator(REGION).evaluate("node => node.scrollWidth - node.clientWidth"),
                        "items": menu_checks,
                    }
                    if not all(item["hit"] for item in menu_checks) or receipt["readerMore"]["overflow"]:
                        raise RuntimeError(f"reader menu is clipped: {receipt['readerMore']}")
                    capture(page, cdp, output / "reader-more-open.png")
                    receipt["exit"] = 0
                    if browser:
                        browser.close()
                        browser = None
                    return receipt
                if mode.endswith("core-d"):
                    set_plugin_size(page, cdp, 1230, 820)
                    traversal = []
                    for finding_id, expected_clause in (
                        ("R002", "第 5 条 · 付款"), ("R003", "第 8 条 · 保密"),
                        ("R001", "第 4 条 · 验收"), ("R003", "第 8 条 · 保密"),
                    ):
                        real_click(page, f'[data-item="{finding_id}"]')
                        await_current(page, finding_id)
                        measured = measure(page)
                        traversal.append({
                            "finding": finding_id,
                            "clause": measured["currentClause"],
                            "title": measured["currentTitle"],
                            "severity": measured["severity"],
                        })
                        if measured["currentClause"] != expected_clause:
                            raise RuntimeError(f"D traversal mismatch at {finding_id}: {measured['currentClause']}")
                    receipt["traversal"] = traversal
                    payment_paragraph = page.locator(".ccp-docx-word p").filter(has_text="合同签署后三十日内").first
                    payment_marker = payment_paragraph.locator('[aria-label="查看这条批注"]').first
                    click_locator(payment_marker)
                    page.locator("[data-review-comments]").first.wait_for(timeout=7000)
                    receipt["paymentMarker"] = {
                        "activeFinding": page.locator(".ccp-detail").get_attribute("data-review-finding"),
                        "commentVisible": page.locator("[data-review-comments]:visible").count(),
                        "decisionChoices": page.locator(".ccp-choice:visible").count(),
                    }
                    if receipt["paymentMarker"]["activeFinding"] != "R002" or receipt["paymentMarker"]["decisionChoices"] != 4:
                        raise RuntimeError(f"payment marker did not select R002 with decisions: {receipt['paymentMarker']}")
                    click_locator(page.locator(".ccp-choice").filter(has_text="仅批注").first)
                    page.wait_for_timeout(300)
                    receipt["paymentDisposition"] = page.locator(
                        '.ccp-choice[aria-pressed="true"]'
                    ).filter(has_text="仅批注").count()
                    if receipt["paymentDisposition"] != 1:
                        raise RuntimeError("comment-only disposition was not selected")
                    real_click(page, '[data-item="R003"]')
                    await_current(page, "R003")
                    real_click(page, ".ccp-clause-link")
                    page.locator(".cc-comment-flash").first.wait_for(timeout=7000)
                    receipt["sourceReturn"] = {
                        "clause": measure(page)["currentClause"],
                        "flashCount": page.locator(".cc-comment-flash").count(),
                    }
                    if receipt["sourceReturn"]["clause"] != "第 8 条 · 保密" or receipt["sourceReturn"]["flashCount"] < 1:
                        raise RuntimeError(f"source return lost clause 8 highlight: {receipt['sourceReturn']}")
                    click_locator(page.get_by_role("button", name="返回审查项", exact=True).first)
                    await_current(page, "R003")
                    knowledge_button = page.get_by_role("button", name="审查知识库", exact=True).first
                    click_locator(knowledge_button)
                    page.locator(".ccp-knowledge-body").first.wait_for(timeout=5000)
                    click_locator(page.get_by_role("button", name="返回审查工作台", exact=True).first)
                    page.locator(".ccp-choice:visible").first.wait_for(timeout=5000)
                    receipt["knowledgeReturn"] = measure(page)
                    if receipt["knowledgeReturn"]["detail"]["y"] > 120 or receipt["knowledgeReturn"]["overflow"]:
                        raise RuntimeError(f"knowledge return lost decision space: {receipt['knowledgeReturn']}")
                    set_plugin_size(page, cdp, 460, 620)
                    real_click(page, "#ccp-tab-operations")
                    cdp.send("Emulation.setEmulatedMedia", {"features": [
                        {"name": "prefers-color-scheme", "value": "dark"},
                        {"name": "prefers-reduced-motion", "value": "reduce"},
                    ]})
                    wait_stable(page, 460)
                    receipt["darkReducedMotion"] = measure(page)
                    if receipt["darkReducedMotion"]["overflow"] or not all(
                        item["topHit"] and item["centerHit"] and item["bottomHit"]
                        for item in receipt["darkReducedMotion"]["choices"]
                    ):
                        raise RuntimeError(f"dark reduced-motion narrow failed: {receipt['darkReducedMotion']}")
                    focus_path = []
                    for _ in range(8):
                        page.keyboard.press("Tab")
                        focus_path.append(page.evaluate("""() => {
                          const node = document.activeElement;
                          return {aria: node?.getAttribute('aria-label') ?? null, text: node?.textContent?.trim().slice(0, 60) ?? null};
                        }"""))
                    receipt["keyboardFocusPath"] = focus_path
                    capture(page, cdp, output / "core-d-dark-narrow.png")
                    receipt["exit"] = 0
                    if browser:
                        browser.close()
                        browser = None
                    return receipt
                if mode.endswith("cold"):
                    set_plugin_size(page, cdp, 460, 620)
                    capture(page, cdp, output / "cold-narrow-before-tab.png")
                    real_click(page, "#ccp-tab-operations")
                    wait_stable(page, 460)
                    measured = with_reference(measure(page), "460x620")
                    if len(measured["choices"]) != 4 or not all(
                        item["topHit"] and item["centerHit"] and item["bottomHit"] for item in measured["choices"]
                    ):
                        raise RuntimeError(f"cold narrow choices are clipped: {measured['choices']}")
                    if measured["overflow"]:
                        raise RuntimeError(f"cold narrow horizontal overflow: {measured['overflow']}")
                    capture(page, cdp, output / "cold-narrow-operations.png")
                    receipt["coldNarrow"] = measured
                    if candidate and measured["detail"]["y"] > 190:
                        raise RuntimeError(f"narrow detail starts too low: {measured['detail']}")
                else:
                    set_plugin_size(page, cdp, 1230, 820)
                    receipt["largeCold"] = with_reference(measure(page), "1230x820")
                    capture(page, cdp, output / "large-cold.png")
                    real_click(page, '[data-item="R003"]')
                    await_current(page, "R003")
                    receipt["largeSwitched"] = with_reference(measure(page), "1230x820")
                    receipt["largeSwitched"]["active"] = page.locator(".ccp-detail").get_attribute("data-review-finding")
                    capture(page, cdp, output / "large-switched.png")
                    real_click(page, '.ccp-clause-link')
                    page.locator(".cc-comment-flash").first.wait_for(timeout=7000)
                    capture(page, cdp, output / "large-original.png")
                    click_locator(page.get_by_role("button", name="返回审查项", exact=True).first)
                    await_current(page, "R003")
                    if page.locator(".ccp-detail").get_attribute("data-review-finding") != "R003":
                        raise RuntimeError("source inspection return lost R003")
                    marker = '[aria-label="查看这条批注"]'
                    real_click(page, marker)
                    page.locator("[data-review-comments]").first.wait_for(timeout=7000)
                    page.wait_for_timeout(300)
                    receipt["commentOpens"] = {
                        "comments": page.locator("[data-review-comments]").count(),
                        "decisionChoices": page.locator(".ccp-choice:visible").count(),
                        "activeFinding": page.locator(".ccp-detail").get_attribute("data-review-finding"),
                    }
                    receipt["commentEvidence"] = page.evaluate(r"""() => {
                      const root = document.querySelector('[data-review-comments]');
                      return [...(root?.querySelectorAll('article') ?? [])].map(node => {
                        const selected = node.querySelector('.ccp-selected-comment');
                        const selectedText = selected?.textContent.trim() ?? '';
                        const button = node.querySelector('.ccp-comment-entry');
                        const buttonText = button?.textContent.trim() ?? '';
                        const articleText = node.textContent.trim();
                        return {
                          selectedTextLength: selectedText.length,
                          selectedTextRepeated: Boolean(selectedText) ? articleText.split(selectedText).length - 1 : 0,
                          selectedTextInsideButton: Boolean(selectedText) && buttonText.includes(selectedText),
                          buttonCount: node.querySelectorAll('.ccp-comment-entry').length,
                        };
                      });
                    }""")
                    if candidate:
                        if receipt["commentOpens"]["decisionChoices"] != 4:
                            raise RuntimeError("candidate comment did not retain four visible decisions")
                        if page.locator(".ccp-detail").get_attribute("data-review-finding") is None:
                            raise RuntimeError("candidate comment hid the current finding identity")
                        if receipt["commentOpens"]["activeFinding"] != "R001":
                            raise RuntimeError(f"unique marker did not select R001: {receipt['commentOpens']['activeFinding']}")
                        if any(item["selectedTextRepeated"] != 1 or item["selectedTextInsideButton"]
                               for item in receipt["commentEvidence"] if item["selectedTextLength"]):
                            raise RuntimeError(f"selected comment body duplicated: {receipt['commentEvidence']}")
                    elif receipt["commentOpens"]["decisionChoices"] != 0:
                        raise RuntimeError("opening a comment did not replace the decision pane")
                    capture(page, cdp, output / "large-comment.png")
                    if not candidate:
                        review_button = page.locator("#ccp-panel-operations .ccp-segment").filter(has_text="复核").first
                        click_locator(review_button)
                        page.locator(".ccp-choice").first.wait_for(timeout=5000)
                    expected_active = page.locator(".ccp-detail").get_attribute("data-review-finding")
                    receipt["activeAfterComment"] = expected_active
                    for width, height, name in ((1000, 820, "wide"), (1000, 620, "short"), (460, 620, "narrow")):
                        set_plugin_size(page, cdp, width, height)
                        if width == 460:
                            real_click(page, "#ccp-tab-operations")
                            wait_stable(page, width)
                        measured = with_reference(measure(page), f"{width}x{height}")
                        measured["active"] = page.locator(".ccp-detail").get_attribute("data-review-finding")
                        if measured["active"] != expected_active:
                            raise RuntimeError(f"resize changed active finding: {measured['active']}")
                        if len(measured["choices"]) != 4 or not all(
                            item["topHit"] and item["centerHit"] and item["bottomHit"] for item in measured["choices"]
                        ):
                            raise RuntimeError(f"{name} choices are clipped: {measured['choices']}")
                        if measured["overflow"]:
                            raise RuntimeError(f"{name} horizontal overflow: {measured['overflow']}")
                        capture(page, cdp, output / f"resized-{name}.png")
                        receipt[name] = measured
                        if candidate and name == "wide" and (
                            (measured["toolbar"] and measured["toolbar"]["height"] > 60)
                            or measured["picker"]["height"] > 60
                        ):
                            raise RuntimeError(f"1000px toolbar wrapped: {measured['toolbar']} {measured['picker']}")
                    set_plugin_size(page, cdp, 1230, 820)
                    await_current(page, expected_active)
                    receipt["expanded"] = with_reference(measure(page), "1230x820")
                    receipt["expanded"]["active"] = page.locator(".ccp-detail").get_attribute("data-review-finding")
                    capture(page, cdp, output / "expanded-large.png")
                    if candidate and receipt["expanded"]["detail"]["y"] > 90:
                        raise RuntimeError(f"candidate detail starts too low: {receipt['expanded']['detail']}")
                    if candidate:
                        for width, name in ((1159, "boundary-1159"), (1160, "boundary-1160"),
                                            (840, "boundary-840"), (841, "boundary-841")):
                            set_plugin_size(page, cdp, width, 820)
                            measured = measure(page)
                            measured["active"] = page.locator(".ccp-detail").get_attribute("data-review-finding")
                            if measured["active"] != expected_active:
                                raise RuntimeError(f"{name} changed active finding: {measured['active']}")
                            if not measured["currentClause"] or not measured["severity"]:
                                raise RuntimeError(f"{name} clipped clause or severity")
                            if len(measured["choices"]) != 4 or not all(
                                item["topHit"] and item["centerHit"] and item["bottomHit"] for item in measured["choices"]
                            ):
                                raise RuntimeError(f"{name} choices are clipped: {measured['choices']}")
                            if measured["overflow"]:
                                raise RuntimeError(f"{name} horizontal overflow: {measured['overflow']}")
                            capture(page, cdp, output / f"{name}.png")
                            receipt[name] = measured
                receipt["exit"] = 0
            except BaseException as error:
                receipt["exit"] = 1
                receipt["error"] = str(error)
                receipt["traceback"] = traceback.format_exc(limit=5)
                if page:
                    try:
                        page.screenshot(path=str(output / f"{mode}-failure.png"), timeout=2000)
                        receipt["visibleText"] = page.locator(REGION).inner_text(timeout=1000)[:3000]
                    except Exception:
                        pass
            if browser:
                browser.close()
                browser = None
    except BaseException as error:
        receipt["exit"] = 1
        receipt["error"] = str(error)
        receipt["traceback"] = traceback.format_exc(limit=5)
        if page:
            try:
                page.screenshot(path=str(output / f"{mode}-failure.png"), timeout=2000)
                visible = page.locator(REGION).inner_text(timeout=1000)[:3000]
                receipt["visibleText"] = visible
            except Exception:
                pass
    finally:
        save(side / "receipt.json", receipt)
        if browser:
            browser.close()
        stop(process, port)
    return receipt


def main() -> int:
    global TARGET_PLUGIN_ROOT
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, help="new absolute directory under /private/tmp")
    parser.add_argument("--executable", default="/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness")
    parser.add_argument("--candidate", action="store_true", help="replay the B/C/D candidate behavior instead of the r8 baseline")
    parser.add_argument("--plugin-root", help="absolute path to the already built plugin; fixture stays in this checkout")
    parser.add_argument("--phase", choices=("both", "warm", "cold", "boundaries", "core-d", "comment-matrix", "final-layout"), default="both")
    args = parser.parse_args()
    if args.plugin_root:
        target = Path(args.plugin_root).expanduser()
        if not target.is_absolute() or not target.is_dir():
            parser.error("--plugin-root must be an existing absolute directory")
        TARGET_PLUGIN_ROOT = target.resolve(strict=True)
    output = output_directory(args.output)
    executable = Path(args.executable).resolve(strict=True)
    app_bundle = executable.parents[1] / "Resources/app.asar"
    expected_asar = "6f019878f523428f452957dbaad601c6468051df4093eda8af751ec65226f88e"
    receipt = {
        "task": "CC-DSH-012-A",
        "candidatePackageVersion": json.loads((TARGET_PLUGIN_ROOT / "package.json").read_text())["version"],
        "hostAsarSha256": sha(app_bundle) if app_bundle.is_file() else None,
        "expectedHostAsarSha256": expected_asar,
        "fixtures": verify_fixtures(),
        "status": "running",
    }
    if receipt["hostAsarSha256"] != expected_asar:
        raise RuntimeError("official DeepSeek Harness 0.2.2-rc.5 identity mismatch")
    client = ensure_client(args.candidate)
    receipt["candidateClientSha256"] = sha(client)
    receipt["candidateHostSha256"] = sha(TARGET_PLUGIN_ROOT / "lib/host-api.js")
    fixture, _session = prepare_fixture(output, comment_matrix=args.phase == "comment-matrix", long_clause=args.phase == "final-layout")
    if args.phase == "comment-matrix":
        receipt["commentMatrixReviewedSha256"] = sha(fixture / "reviewed.docx")
    wide = prepare_side(output, "wide", fixture)
    narrow = prepare_side(output, "narrow", fixture)
    try:
        if args.phase == "boundaries":
            receipt["wide"] = run_side(wide, executable, "candidate-boundaries", client, output, candidate=True)
        elif args.phase == "core-d":
            receipt["wide"] = run_side(wide, executable, "candidate-core-d", client, output, candidate=True)
        elif args.phase == "comment-matrix":
            receipt["wide"] = run_side(wide, executable, "candidate-comment-matrix", client, output, candidate=True)
        elif args.phase == "final-layout":
            if not args.candidate:
                raise ValueError("final-layout requires --candidate")
            receipt["wide"] = run_side(wide, executable, "candidate-final-layout", client, output, candidate=True)
        elif args.candidate:
            if args.phase != "cold":
                receipt["wide"] = run_side(wide, executable, "candidate-warm", client, output, candidate=True)
            if args.phase != "warm":
                receipt["narrow"] = run_side(narrow, executable, "candidate-cold", client, output, candidate=True)
        else:
            if args.phase != "cold":
                receipt["wide"] = run_side(wide, executable, "warm-sequence", client, output)
            if args.phase != "warm":
                receipt["narrow"] = run_side(narrow, executable, "cold-narrow", client, output)
        selected = [receipt[name] for name in ("wide", "narrow") if name in receipt]
        receipt["status"] = "passed" if selected and all(side["exit"] == 0 for side in selected) else "failed"
        return 0 if receipt["status"] == "passed" else 1
    finally:
        receipt["runtime"] = {
            "pluginRoot": "plugins/dsh-contract-copilot",
            "pluginSource": "explicit-root" if args.plugin_root else "driver-checkout",
            "gitHead": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=PLUGIN_ROOT, text=True).strip(),
            "isolation": "fresh DSH_HOME, Electron user data, process HOME, sessions and workspace",
            "modelAdapters": "disabled",
        }
        save(output / "baseline.json", receipt)
        print(f"receipt: {output / 'baseline.json'}", flush=True)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except KeyboardInterrupt:
        raise SystemExit(130)
    except BaseException as error:
        print(f"FAILED: {error}", file=sys.stderr)
        raise SystemExit(1)
