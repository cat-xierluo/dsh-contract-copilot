#!/usr/bin/env python3
"""CC-DSH-012-F: two-contract UI chain against real Host routes and a deterministic agent."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import urllib.parse

from playwright.sync_api import sync_playwright, expect


PLUGIN_ROOT = Path(os.environ["CC_F_PLUGIN_ROOT"]).resolve() if os.environ.get("CC_F_PLUGIN_ROOT") else Path(__file__).resolve().parents[1]
SOURCE = PLUGIN_ROOT / "tests/fixtures/contract-review-012/source.docx"
REGION = '[aria-label="Contract Copilot 审查工作台"]'


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def save_json(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


SECOND_CONTRACT_SCRIPT = """
import sys
from docx import Document
doc = Document()
doc.add_heading('软件采购与实施合同（第二单变体）', 0)
doc.add_paragraph('甲方：海泽数字（示例）')
doc.add_paragraph('乙方：软件供应商（示例）')
doc.add_paragraph('第 4 条 验收')
doc.add_paragraph('软件交付后五个工作日内未提出异议的，视为验收合格。')
doc.add_paragraph('第 5 条 付款')
doc.add_paragraph('合同签署后三十日内支付全款。')
doc.add_paragraph('第 8 条 保密')
doc.add_paragraph('双方对履约过程中获取的全部信息永久保密。')
doc.add_paragraph('第 9 条 售后')
doc.add_paragraph('供应商提供软件维护，具体响应时限由双方另行沟通。')
doc.save(sys.argv[1])
"""


def write_second_contract(path: Path) -> None:
    subprocess.run(['python3', '-c', SECOND_CONTRACT_SCRIPT, str(path)], check=True, timeout=60)


def output_dir(raw: str | None) -> Path:
    path = Path(raw).expanduser().resolve() if raw else Path("/private/tmp") / f"contract-review-012-f-ui-{int(time.time())}"
    if not str(path).startswith("/private/tmp/") or path.exists():
        raise ValueError(f"output must be a new path under /private/tmp: {path}")
    path.mkdir(mode=0o700, parents=True)
    return path


def button(page, name: str):
    return page.get_by_role("button", name=name, exact=True).first


def screenshot(page, output: Path, name: str) -> str:
    path = output / f"{name}.png"
    page.screenshot(path=str(path), full_page=False)
    return path.name


def import_file(page, file: Path) -> None:
    page.locator('input[aria-label="选择本机合同 DOCX"]').first.set_input_files(str(file))
    page.locator(".ccp-docx-word").first.wait_for(state="visible", timeout=45_000)
    page.get_by_text("确认本次审查设置").first.wait_for(state="visible", timeout=20_000)


def fill_setup(page, *, client: str | None, create_client: bool, side: str,
               select_rule: str | None = None, prior_rule: str | None = None) -> None:
    page.get_by_label("合同类型（必选）").first.select_option(label="买卖合同")
    page.get_by_label("审查立场").first.select_option(label=side)
    page.get_by_label("审查目的").first.select_option(label="签约前把关")
    if create_client:
        button(page, "新建客户档案").click()
        page.get_by_label("客户名称").first.fill(client or "")
        page.get_by_label("主要业务和常见交易（选填）").first.fill("设备采购、部署实施、验收与售后。")
        button(page, "创建并选用").click()
        button(page, "创建并选用").wait_for(state="hidden", timeout=15_000)
    elif client:
        page.get_by_label("委托方档案").first.select_option(label=client)
    page.get_by_label("本轮重点").first.fill("核对验收、付款、保密和交付清单；保留业务口径。")
    page.get_by_label("审查口径").first.select_option(label="常规")
    page.get_by_label("署名审查人").first.fill("合成审查人")
    page.get_by_label("署名机构").first.fill("合成机构")
    if prior_rule:
        page.get_by_label(f"{prior_rule} · v1").first.check()
    if select_rule:
        page.get_by_label(f"{select_rule} · v1").first.check()
    button(page, "确认设置并生成候审双稿").click()


def decide_all(page, *, first_round: bool = False) -> None:
    for finding_id in ("R001", "R002", "R003"):
        page.locator(f'[data-item="{finding_id}"]').first.click()
        if finding_id == "R001" and first_round:
            note = page.get_by_label("R001 律师备注").first
            if not note.is_visible():
                page.get_by_text("等级与内部备注", exact=True).first.click()
            page.get_by_label("R001 律师备注").first.fill("验收须提交测试报告，并由采购及信息安全负责人书面确认。")
        button(page, "按建议处理").click()
    page.locator('[data-item="R004"]').first.click()
    button(page, "排除本项" if first_round else "仅意见书").click()
    button(page, "核对决定 →").click()
    if first_round:
        final = button(page, "确认逐项决定并生成正式双件")
        expect(page.get_by_text("将排除 1 项风险")).to_be_visible()
        expect(page.get_by_text("全文事项：交付材料清单待确认", exact=False).last).to_be_visible()
        disabled_before = final.is_disabled()
        page.get_by_label("我确认以上风险不写入修订稿和意见书").check()
        enabled_after = final.is_enabled()
        page.evaluate("value => { window.__ccfOmissionGate = value }", {
            "disabledBefore": disabled_before, "enabledAfter": enabled_after,
        })
        if not disabled_before or not enabled_after:
            raise RuntimeError("omission confirmation did not gate final generation")
    page.wait_for_timeout(100)
    page.evaluate("""() => {
      const final = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === '确认逐项决定并生成正式双件')
      const rect = final?.getBoundingClientRect()
      const hit = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null
      window.__ccfDebugSummary = {
        summaryCount: document.querySelectorAll('.ccp-summary').length,
        findingCount: document.querySelectorAll('[data-review-finding]').length,
        actionsText: document.querySelector('.ccp-actions')?.innerText ?? null,
        final: final ? {
          visible: !!(rect && rect.width && rect.height), enabled: !final.disabled,
          rect: rect ? {x:rect.x,y:rect.y,width:rect.width,height:rect.height} : null,
          centerHit: !!hit && (hit === final || final.contains(hit)),
        } : null,
      }
    }""")
    button(page, "确认逐项决定并生成正式双件").click()


def assert_pending_draft(page) -> None:
    page.locator('[data-review-finding="R001"]').first.wait_for(state="visible", timeout=120_000)
    button(page, "稿件与设置").click()
    pending = page.locator('[aria-label="本轮待审批成果"]').first
    pending.wait_for(state="visible", timeout=60_000)
    reviewed = pending.get_by_role("link", name="修订稿", exact=True)
    report = pending.get_by_role("link", name="意见书", exact=True)
    reviewed.wait_for(state="visible", timeout=30_000)
    report.wait_for(state="visible", timeout=30_000)
    reviewed_href = reviewed.get_attribute("href") or ""
    report_href = report.get_attribute("href") or ""
    if "kind=draft-reviewed" not in reviewed_href or "draftId=" not in reviewed_href:
        raise RuntimeError(f"pending reviewed link is not draft-bound: {reviewed_href}")
    if "kind=draft-report" not in report_href or "draftId=" not in report_href:
        raise RuntimeError(f"pending report link is not draft-bound: {report_href}")
    button(page, "返回审查项").click()
    page.locator('[data-review-finding="R001"]').first.wait_for(state="visible", timeout=30_000)


def assert_frozen_setup(page) -> None:
    button(page, "稿件与设置").click()
    details = page.locator(".ccp-review-tools details").filter(has_text="本轮已确认的审查设置").first
    details.wait_for(state="visible", timeout=30_000)
    if not details.evaluate("node => node.open"):
        details.locator("summary").first.click()
    page.get_by_text("本轮已确认的审查设置").first.wait_for(state="visible", timeout=30_000)
    context_details = details.locator("details").filter(has_text="本轮材料与口径").first
    if not context_details.evaluate("node => node.open"):
        context_details.locator("summary").first.click()
    page.get_by_text("生产环境上线前必须提交测试报告，并由采购及信息安全负责人书面确认。").first.wait_for(
        state="visible", timeout=30_000
    )
    button(page, "返回审查项").click()
    page.locator('[data-review-finding="R001"]').first.wait_for(state="visible", timeout=30_000)


def wait_delivery(page) -> None:
    page.locator('[aria-label="本轮交付"]').first.wait_for(state="visible", timeout=120_000)
    page.get_by_role("link", name="下载正式审查稿").first.wait_for(state="visible", timeout=30_000)
    page.get_by_role("link", name="下载意见书").first.wait_for(state="visible", timeout=30_000)


def save_first_experience(page) -> None:
    page.get_by_text("R001 · 验收标准与签字人未明确 · 待提炼").first.click()
    page.get_by_placeholder("遇到什么情形，应当怎么处理？").first.fill(
        "生产环境上线前必须提交测试报告，并由采购及信息安全负责人书面确认。"
    )
    page.get_by_text("确认适用于该客户的同类合同，且代表立场相同").first.check()
    button(page, "确认加入客户口径").click()
    page.get_by_text("客户口径已保存").first.wait_for(state="visible", timeout=20_000)


def download_hash(context, url: str) -> str:
    response = context.request.get(url)
    if not response.ok:
        raise RuntimeError(f"download failed {response.status}: {url}")
    return sha(response.body())


def delivery_links(page) -> tuple[str, str]:
    reviewed = page.get_by_role("link", name="下载正式审查稿").first
    report = page.get_by_role("link", name="下载意见书").first
    return reviewed.get_attribute("href") or "", report.get_attribute("href") or ""


def open_record(page, row_id: str) -> None:
    row = page.locator(f'[data-record-id="{row_id}"]').first
    record_name = row.locator(".ccp-record-name").first.inner_text()
    row.locator(".ccp-record-row").first.click()
    page.locator(".ccp-title").filter(has_text=record_name).first.wait_for(state="visible", timeout=20_000)
    return page


def records_button_label(page) -> str:
    control = page.get_by_role("button", name=re.compile("^(审查记录|返回合同|隐藏记录)$")).first
    control.wait_for(state="visible", timeout=20_000)
    return control.inner_text().strip()


def reveal_records(page) -> str:
    label = records_button_label(page)
    if label == "审查记录":
        page.get_by_role("button", name=label, exact=True).first.click()
    page.locator("[data-record-id]").first.wait_for(state="visible", timeout=20_000)
    return label


def close_records_if_overlay(page) -> None:
    label = records_button_label(page)
    if label == "返回合同":
        page.get_by_role("button", name=label, exact=True).first.click()


def upload_api(context, url: str, file: Path) -> None:
    response = context.request.post(
        urllib.parse.urljoin(url, "/api/contract-copilot.import-docx"),
        data=file.read_bytes(),
        headers={
            "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "x-cc-file-name": urllib.parse.quote(file.name),
        },
    )
    if not response.ok:
        raise RuntimeError(f"same-name import failed: {response.status} {response.text()}")


def start_server(output: Path, skip_build: bool, retry_delivery: bool) -> tuple[subprocess.Popen, dict]:
    if not skip_build:
        build = subprocess.run(
            ["pnpm", "run", "build"], cwd=PLUGIN_ROOT, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180,
        )
        (output / "build.log").write_text(build.stdout)
        if build.returncode != 0:
            raise RuntimeError(f"plugin build failed with {build.returncode}")
    log = (output / "server.log").open("w")
    process = subprocess.Popen(
        ["node", str(PLUGIN_ROOT / "scripts/verify-review-012-f-server.mjs")],
        cwd=PLUGIN_ROOT, stdout=subprocess.PIPE, stderr=log, text=True,
        env={**os.environ.copy(), "CC_F_RUNTIME": str(output / "host-runtime"),
             "CC_F_RETRY_DELIVERY": "1" if retry_delivery else "0"},
    )
    line = process.stdout.readline() if process.stdout else ""
    if not line:
        raise RuntimeError("server exited before ready")
    payload = json.loads(line)
    if not payload.get("ready") or not payload.get("url"):
        raise RuntimeError(f"server not ready: {payload}")
    return process, payload


def run_flow(server_payload: dict, output: Path, retry_delivery: bool, reconnect: bool) -> dict:
    checks: dict[str, object] = {}
    first = output / "sources/first"
    second = output / "sources/second"
    other = output / "sources/other"
    same_a = output / "sources/same-a"
    same_b = output / "sources/same-b"
    for directory in (first, second, other, same_a, same_b):
        directory.mkdir(parents=True, mode=0o700)
    shutil.copyfile(SOURCE, first / "两单甲软件采购与实施合同.docx")
    write_second_contract(second / "两单乙软件采购与实施合同.docx")
    shutil.copyfile(SOURCE, other / "隔离样稿软件采购与实施合同.docx")
    shutil.copyfile(SOURCE, same_a / "同名样稿.docx")
    shutil.copyfile(SOURCE, same_b / "同名样稿.docx")
    sources = {
        "firstSha256": sha((first / "两单甲软件采购与实施合同.docx").read_bytes()),
        "secondSha256": sha((second / "两单乙软件采购与实施合同.docx").read_bytes()),
        "isolationSha256": sha((other / "隔离样稿软件采购与实施合同.docx").read_bytes()),
        "sameNameControl": "two copies of first source; same-byte list identity control only",
    }
    checks["sources"] = sources
    docx_requests: list[dict[str, object]] = []
    checks["docxRequests"] = docx_requests
    served_client: list[str] = []
    with sync_playwright() as playwright:
        executable = os.environ.get("CC_F_BROWSER") or "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        browser = playwright.chromium.launch(headless=True, executable_path=str(executable))
        context = browser.new_context(viewport={"width": 1500, "height": 900})
        page = context.new_page()
        page_errors: list[str] = []
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        def record_docx_response(response):
            try:
                if urllib.parse.urlparse(response.url).path == "/client.js":
                    served_client.append(sha(response.body()))
                    return
                if urllib.parse.urlparse(response.url).path != "/api/contract-copilot.download":
                    return
                body = response.body()
                docx_requests.append({
                    "url": response.url,
                    "status": response.status,
                    "contentType": response.headers.get("content-type", ""),
                    "byteLength": len(body),
                    "sha256": sha(body),
                })
            except Exception as error:
                docx_requests.append({"url": response.url, "diagnosticError": str(error)})
        page.on("response", record_docx_response)
        try:
            page.goto(server_payload["url"], wait_until="domcontentloaded")
            page.locator('[data-key="contract-copilot"]').first.click()
            page.locator(REGION).wait_for(state="visible", timeout=30_000)
            page.get_by_text("尚无审查记录。选择本机 DOCX 即可开始初读。").first.wait_for(state="visible")
            checks["emptyState"] = True

            import_file(page, first / "两单甲软件采购与实施合同.docx")
            fill_setup(page, client="海泽数字（示例）", create_client=True, side="甲方")
            page.locator('[data-review-finding="R001"]').first.wait_for(state="visible", timeout=120_000)
            assert_pending_draft(page)
            page.get_by_text("待复核修订稿", exact=True).first.wait_for(state="visible", timeout=60_000)
            checks["firstChainDraft"] = {
                "comments": page.locator(".ccp-docx-word [role=button]").count(),
                "inserts": page.locator(".ccp-docx-word ins").count(),
                "deletes": page.locator(".ccp-docx-word del").count(),
                "screenshots": [screenshot(page, output, "first-draft")],
            }

            decide_all(page, first_round=True)
            checks["omissionGate"] = page.evaluate("() => window.__ccfOmissionGate ?? null")
            if retry_delivery:
                button(page, "按已批准决定重试").wait_for(state="visible", timeout=60_000)
                draft_requests = [request for request in docx_requests if "kind=draft-reviewed" in str(request.get("url"))]
                if not draft_requests:
                    raise RuntimeError("未找到首单候审稿请求，无法绑定重试记录")
                first_session_id = urllib.parse.parse_qs(urllib.parse.urlparse(str(draft_requests[-1]["url"])).query)["sessionId"][0]

                def read_detail() -> dict:
                    endpoint = "contract-copilot.detail"
                    response = context.request.post(
                        urllib.parse.urljoin(server_payload["url"], "/api/" + endpoint),
                        data=json.dumps({"type": "client-request", "rpcId": "retry-check", "method": endpoint,
                                         "payload": {"sessionId": first_session_id}}),
                        headers={"content-type": "application/json"},
                    )
                    result = response.json().get("result", {})
                    if not response.ok or result.get("ok") is not True:
                        raise RuntimeError("重试前后读取真实 Host detail 失败")
                    return result["value"]["session"]

                def analysis_count() -> int:
                    response = context.request.get(urllib.parse.urljoin(server_payload["url"], "/__driver/diagnostics"))
                    if not response.ok:
                        raise RuntimeError("无法读取隔离分析调用诊断")
                    return sum(event.get("id") == first_session_id and event.get("phase") == "analysis"
                               and event.get("event") == "settle-start"
                               for event in response.json().get("agentEvents", []))

                before = read_detail()
                before_review = before.get("planReview", {})
                before_analysis = analysis_count()
                if before_review.get("status") != "approved" or not before_review.get("approvedPlanHash"):
                    raise RuntimeError("模拟失败后批准计划不可用")
                button(page, "按已批准决定重试").click()
                wait_delivery(page)
                after = read_detail()
                after_review = after.get("planReview", {})
                checks["retryDelivery"] = {
                    "approvedHashBefore": before_review["approvedPlanHash"],
                    "approvedHashAfter": after_review.get("approvedPlanHash"),
                    "decisionsUnchanged": before_review.get("decisions") == after_review.get("decisions"),
                    "analysisCountBefore": before_analysis,
                    "analysisCountAfter": analysis_count(),
                    "finalPairVisible": page.get_by_role("link", name="下载正式审查稿").first.is_visible()
                    and page.get_by_role("link", name="下载意见书").first.is_visible(),
                }
            wait_delivery(page)
            reviewed_href, report_href = delivery_links(page)
            experience_candidate = page.get_by_text("R001 · 验收标准与签字人未明确 · 待提炼").first
            experience_candidate.wait_for(state="visible", timeout=30_000)
            checks["firstDelivery"] = {
                "reviewedHash": download_hash(context, reviewed_href),
                "reportHash": download_hash(context, report_href),
                "experienceCandidate": page.get_by_text("R001 · 验收标准与签字人未明确 · 待提炼").count() == 1,
            }
            if reconnect:
                reviewed_id = urllib.parse.parse_qs(urllib.parse.urlparse(reviewed_href).query).get("sessionId", [None])[0]
                report_id = urllib.parse.parse_qs(urllib.parse.urlparse(report_href).query).get("sessionId", [None])[0]
                if not reviewed_id or report_id != reviewed_id:
                    raise RuntimeError("断线前正式双件的记录身份不一致")
                label_before = page.locator("[data-document-reader]").first.get_attribute("aria-label")
                if not label_before:
                    raise RuntimeError("断线前文档阅读器身份不可见")
                banner = page.get_by_text("与工作台的连接已断开，正在重新连接…", exact=True)
                load_error = page.get_by_text("工作台连接失败：", exact=False)
                paused = page.get_by_text("实时更新已暂停", exact=False)
                try:
                    context.set_offline(True)
                    page.wait_for_function("""() => [...document.querySelectorAll('[role="status"],[role="alert"]')]
                      .some(node => node.getClientRects().length &&
                        (node.textContent.includes('与工作台的连接已断开，正在重新连接') ||
                         node.textContent.includes('工作台连接失败：')))""", timeout=30_000)
                    offline_kind = "banner" if banner.is_visible() else "load-error" if load_error.is_visible() else "unknown"
                finally:
                    context.set_offline(False)
                online_started = time.monotonic()
                banner.wait_for(state="hidden", timeout=45_000)
                load_error.wait_for(state="hidden", timeout=45_000)
                page.locator("[data-document-reader]").first.wait_for(state="visible", timeout=45_000)
                reviewed_after, report_after = delivery_links(page)
                reviewed_id_after = urllib.parse.parse_qs(urllib.parse.urlparse(reviewed_after).query).get("sessionId", [None])[0]
                report_id_after = urllib.parse.parse_qs(urllib.parse.urlparse(report_after).query).get("sessionId", [None])[0]
                checks["reconnect"] = {
                    "offlineIndicatorVisible": offline_kind != "unknown",
                    "offlineIndicatorKind": offline_kind,
                    "offlineIndicatorsCleared": not banner.is_visible() and not load_error.is_visible(),
                    "sameSession": reviewed_id_after == reviewed_id and report_id_after == reviewed_id,
                    "sameDocumentLabel": page.locator("[data-document-reader]").first.get_attribute("aria-label") == label_before,
                    "reviewedHashUnchanged": download_hash(context, reviewed_after) == checks["firstDelivery"]["reviewedHash"],
                    "reportHashUnchanged": download_hash(context, report_after) == checks["firstDelivery"]["reportHash"],
                    "recoverySeconds": round(time.monotonic() - online_started, 1),
                    "liveUpdatesPausedVisible": paused.is_visible(),
                    "statePolls": page.evaluate("""() => performance.getEntriesByType('resource')
                      .filter(entry => entry.name.includes('/contract-copilot.state')).length"""),
                    "eventStreams": page.evaluate("""() => performance.getEntriesByType('resource')
                      .filter(entry => entry.name.includes('/contract-copilot.events')).length"""),
                    "scope": "browser-network offline/online; no browser or Host restart",
                }
                return checks
            save_first_experience(page)
            checks["firstExperienceSaved"] = True

            click_button = button
            click_button(page, "审查知识库").click()
            page.get_by_role("heading", name="审查知识库").wait_for(state="visible", timeout=20_000)
            page.get_by_label("搜索口径").first.fill("生产环境")
            page.get_by_text("生产环境上线前必须提交测试报告，并由采购及信息安全负责人书面确认。").first.wait_for(state="visible")
            knowledge = {"visible": True}
            knowledge["dimensions"] = page.evaluate("""() => {
              const root=document.querySelector('.ccp-workbench'), panel=document.querySelector('.ccp-knowledge-body');
              const dims=node=>({clientWidth:node.clientWidth,scrollWidth:node.scrollWidth});
              const bounds=panel.getBoundingClientRect();
              const out=[...panel.querySelectorAll('*')].filter(node=>{
                const style=getComputedStyle(node), rect=node.getBoundingClientRect();
                if(!rect.width||!rect.height||style.visibility==='hidden'||style.display==='none')return false;
                if(style.textOverflow==='ellipsis'||style.overflowX==='hidden'||style.overflowX==='clip')return false;
                return rect.left<bounds.left-1||rect.right>bounds.right+1;
              }).slice(0,20).map(node=>({tag:node.tagName,className:node.className,left:node.getBoundingClientRect().left,right:node.getBoundingClientRect().right}));
              return {root:dims(root),panel:dims(panel),out};
            }""")
            dims = knowledge["dimensions"]
            knowledge["overflow"] = (
                dims["root"]["scrollWidth"] > dims["root"]["clientWidth"] + 1
                or dims["panel"]["scrollWidth"] > dims["panel"]["clientWidth"] + 1
                or len(dims["out"]) > 0
            )
            screenshot(page, output, "knowledge-first")
            click_button(page, "返回审查工作台").click()
            page.locator("[data-review-document]").first.wait_for(state="visible", timeout=20_000)
            knowledge_button = page.get_by_role("button", name="审查知识库").first
            knowledge["focusRestored"] = knowledge_button.evaluate("node => document.activeElement === node")
            checks["knowledgeFirst"] = knowledge

            parent_reviewed = download_hash(context, reviewed_href)
            parent_report = download_hash(context, report_href)

            records_label = reveal_records(page)
            first_row = page.locator('[data-record-id]').first
            first_id = first_row.get_attribute("data-review-id") or first_row.get_attribute("data-record-id")
            first_name = first_row.locator(".ccp-record-name").first.inner_text()
            import_file(page, second / "两单乙软件采购与实施合同.docx")
            page.get_by_label("合同类型（必选）").first.select_option(label="买卖合同")
            page.get_by_label("审查立场").first.select_option(label="甲方")
            page.get_by_label("委托方档案").first.select_option(label="海泽数字（示例）")
            recommendation = page.locator('[aria-label="本轮可选口径"]').first
            recommendation.wait_for(state="visible", timeout=20_000)
            rule_box = page.get_by_label("验收标准与签字人未明确 · v1").first
            checks["secondRecommendation"] = {
                "visible": recommendation.is_visible(),
                "defaultSelected": rule_box.is_checked(),
                "sourceVisible": page.get_by_text("查看来源和适用范围").first.is_visible(),
            }
            rule_box.check()
            fill_setup(page, client="海泽数字（示例）", create_client=False, side="甲方")
            assert_pending_draft(page)
            assert_frozen_setup(page)
            checks["secondRuleFrozen"] = True
            decide_all(page)
            wait_delivery(page)
            checks["secondChainDelivered"] = True
            second_reviewed, second_report = delivery_links(page)
            checks["secondDeliveryHashes"] = {
                "reviewed": download_hash(context, second_reviewed),
                "report": download_hash(context, second_report),
            }
            screenshot(page, output, "second-delivered")

            reveal_records(page)
            page.get_by_label("搜索审查记录").first.fill("两单甲")
            page.get_by_label("搜索审查记录").first.fill("隔离样稿")
            import_file(page, other / "隔离样稿软件采购与实施合同.docx")
            page.get_by_label("合同类型（必选）").first.select_option(label="买卖合同")
            page.get_by_label("审查立场").first.select_option(label="甲方")
            page.get_by_label("委托方档案").first.select_option(label="海泽数字（示例）")
            prior = page.get_by_label("验收标准与签字人未明确 · v1").first
            prior.check()
            page.get_by_label("审查立场").first.select_option(label="乙方")
            page.get_by_text("所选口径已变更、停用或不再匹配，请清除后重新选择。").first.wait_for(state="visible")
            checks["sideSwitchNoRecommendation"] = page.locator('[aria-label="本轮可选口径"]').count() == 0
            button(page, "清除失效选择").click()
            page.get_by_label("审查立场").first.select_option(label="甲方")
            page.get_by_label("验收标准与签字人未明确 · v1").first.check()
            button(page, "新建客户档案").click()
            page.get_by_label("客户名称").first.fill("乙客户")
            button(page, "创建并选用").click()
            button(page, "创建并选用").wait_for(state="hidden", timeout=15_000)
            page.get_by_text("已移除不属于新客户的口径；仍适用的行业口径保留，请重新核对。").first.wait_for(state="visible")
            checks["clientSwitch"] = {
                "notice": True,
                "ruleCleared": page.get_by_label("验收标准与签字人未明确 · v1").count() == 0,
            }
            page.get_by_label("审查立场").first.select_option(label="乙方")
            checks["otherScopeNoRecommendation"] = page.locator('[aria-label="本轮可选口径"]').count() == 0
            fill_setup(page, client="乙客户", create_client=False, side="乙方")
            page.locator('[data-review-finding="R001"]').first.wait_for(state="visible", timeout=120_000)
            assert_pending_draft(page)
            decide_all(page)
            wait_delivery(page)
            checks["otherChainDelivered"] = True

            reveal_records(page)
            page.get_by_label("搜索审查记录").first.fill("两单甲")
            open_record(page, str(first_id))
            close_records_if_overlay(page)
            page.get_by_text("已复核的条款", exact=True).first.click()
            original_finding = page.locator('[data-review-finding="R001"]').first
            original_finding.get_by_text("案内追问").first.click()
            followup = original_finding.locator("details").filter(has_text="案内追问").first
            question_field = followup.locator("textarea").nth(0)
            answer_field = followup.locator("textarea").nth(1)
            source_field = followup.locator('input:not([type="checkbox"])').first
            question_field.fill("生产环境联署测试的责任人是否已确认？")
            source_field.fill("合成业务确认纪要")
            answer_field.fill("必须由业务负责人和技术负责人共同书面确认。")
            assert question_field.input_value() == "生产环境联署测试的责任人是否已确认？"
            assert source_field.input_value() == "合成业务确认纪要"
            assert answer_field.input_value() == "必须由业务负责人和技术负责人共同书面确认。"
            followup.get_by_text("已核对答复和来源").first.check()
            button(page, "保存并确认答复").click()
            page.get_by_text("已复核的条款", exact=True).first.wait_for(state="visible", timeout=20_000)
            record_details = page.locator("details").filter(has_text="已复核的条款").first
            page.wait_for_function(
                "() => [...document.querySelectorAll('summary')].some(node => node.textContent.includes('答复已确认'))",
                timeout=20_000,
            )
            checks["followupDisclosureCollapsedAfterSave"] = not record_details.evaluate("node => node.open")
            if checks["followupDisclosureCollapsedAfterSave"]:
                raise RuntimeError("保存答复后已复核条款自动收起，未保留原追问位置")
            original_finding = page.locator('[data-review-finding="R001"]').first
            saved_followup = original_finding.locator("details").filter(has_text="案内追问").first
            checks["followupInnerOpenAfterSave"] = saved_followup.evaluate("node => node.open")
            if not saved_followup.evaluate("node => node.open"):
                raise RuntimeError("保存答复后案内追问未保持展开")
            original_finding.get_by_role("button", name="用已确认答复发起复审").click()
            page.locator('[data-review-finding="R001"]').first.wait_for(state="visible", timeout=120_000)
            assert_pending_draft(page)
            checks["followupRoundOpened"] = True
            decide_all(page)
            wait_delivery(page)
            followup_reviewed, followup_report = delivery_links(page)
            checks["followupRoundDelivered"] = {
                "reviewedHash": download_hash(context, followup_reviewed),
                "reportHash": download_hash(context, followup_report),
            }
            checks["parentPreserved"] = {
                "reviewed": download_hash(context, reviewed_href) == parent_reviewed,
                "report": download_hash(context, report_href) == parent_report,
            }
            button(page, "返回原审查").click()
            original_card = page.locator('[data-review-finding="R001"]').first
            original_card.wait_for(state="visible", timeout=30_000)
            page.wait_for_function(
                "() => document.activeElement?.getAttribute('data-review-finding') === 'R001'",
                timeout=15_000,
            )
            checks["followupReturnOriginalFocused"] = True

            reveal_records(page)
            page.get_by_label("搜索审查记录").first.fill("")
            upload_api(context, server_payload["url"], same_a / "同名样稿.docx")
            upload_api(context, server_payload["url"], same_b / "同名样稿.docx")
            page.locator(".ccp-record-name", has_text="同名样稿").first.wait_for(state="visible", timeout=20_000)
            identities = page.locator(".ccp-record-identity").all_inner_texts()
            checks["sameNameRecords"] = {
                "count": page.locator(".ccp-record-name", has_text="同名样稿").count(),
                "uniqueShortIds": len(set(identities)) == len(identities),
                "identities": identities[:4],
            }
            screenshot(page, output, "same-name-list")
            checks["pageErrors"] = page_errors
        except Exception as error:
            failure = {
                "error": str(error),
                "url": page.url,
                "title": page.title(),
                "pageErrors": [*page_errors, *page.evaluate("() => window.__ccfPageErrors ?? []")],
                "registrations": page.evaluate(
                    "() => (window.__ccfRegistrations ?? []).map(item => ({name: item.options?.name, key: item.options?.key, id: item.options?.id, label: item.options?.label}))"
                ),
                "mountProps": page.evaluate("() => window.__ccfMountProps ?? null"),
                "debugSummary": page.evaluate("() => window.__ccfDebugSummary ?? null"),
                "statusTitles": page.evaluate(
                    "() => [...document.querySelectorAll('[role=\"status\"][title]')].map(node => ({text: node.textContent?.trim() ?? '', title: node.getAttribute('title') ?? ''}))"
                ),
                "docxRequests": docx_requests,
                "bodyText": page.locator("body").inner_text(timeout=2000)[:4000],
            }
            try:
                response = context.request.get(urllib.parse.urljoin(server_payload["url"], "/__driver/diagnostics"))
                failure["serverDiagnostics"] = response.json() if response.ok else {"status": response.status}
            except Exception as diagnostic_error:
                failure["serverDiagnostics"] = {"error": str(diagnostic_error)}
            try:
                failure["screenshot"] = screenshot(page, output, "failure")
            except Exception:
                failure["screenshot"] = None
            checks["failure"] = failure
            checks["pageErrors"] = failure["pageErrors"]
        finally:
            checks["servedClientSha256"] = served_client
            browser.close()
    return checks


def business_assertions(checks: dict[str, object]) -> dict[str, bool]:
    def mapping(key: str) -> dict[str, object]:
        value = checks.get(key)
        return value if isinstance(value, dict) else {}

    def positive(value: object) -> bool:
        return isinstance(value, int) and not isinstance(value, bool) and value > 0

    def is_true(value: object) -> bool:
        return value is True

    first_draft = mapping("firstChainDraft")
    first_delivery = mapping("firstDelivery")
    knowledge = mapping("knowledgeFirst")
    recommendation = mapping("secondRecommendation")
    client_switch = mapping("clientSwitch")
    parent = mapping("parentPreserved")
    same_name = mapping("sameNameRecords")
    return {
        "firstChainDraftComments": positive(first_draft.get("comments")),
        "firstChainDraftInserts": positive(first_draft.get("inserts")),
        "firstChainDraftDeletes": positive(first_draft.get("deletes")),
        "firstExperienceCandidate": is_true(first_delivery.get("experienceCandidate")),
        "omissionGate": is_true(mapping("omissionGate").get("disabledBefore")) and is_true(mapping("omissionGate").get("enabledAfter")),
        "knowledgeFocusRestored": is_true(knowledge.get("focusRestored")),
        "knowledgeNoOverflow": is_true(knowledge.get("overflow") is False),
        "secondRecommendationVisible": is_true(recommendation.get("visible")),
        "secondRecommendationSource": is_true(recommendation.get("sourceVisible")),
        "secondRecommendationNotDefault": is_true(recommendation.get("defaultSelected") is False),
        "secondRuleFrozen": is_true(checks.get("secondRuleFrozen")),
        "clientSwitchNotice": is_true(client_switch.get("notice")),
        "clientSwitchRuleCleared": is_true(client_switch.get("ruleCleared")),
        "otherScopeNoRecommendation": is_true(checks.get("otherScopeNoRecommendation")),
        "sideSwitchNoRecommendation": is_true(checks.get("sideSwitchNoRecommendation")),
        "followupReturnOriginalFocused": is_true(checks.get("followupReturnOriginalFocused")),
        "parentReviewedPreserved": is_true(parent.get("reviewed")),
        "parentReportPreserved": is_true(parent.get("report")),
        "sameNameCount": same_name.get("count") == 2,
        "sameNameUniqueShortIds": is_true(same_name.get("uniqueShortIds")),
        "servedClientMatchesDisk": (
            len(checks.get("servedClientSha256", [])) == 1
            and checks.get("servedClientSha256", [None])[0] == checks.get("expectedClientSha256")
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", help="new absolute path under /private/tmp")
    parser.add_argument("--skip-build", action="store_true")
    parser.add_argument("--retry-delivery", action="store_true",
                        help="simulate an Agent idle before first delivery, then retry approved plan")
    parser.add_argument("--reconnect", action="store_true",
                        help="interrupt and restore browser networking after first delivery")
    args = parser.parse_args()
    if not os.environ.get("CC_F_SKILL_ROOT"):
        raise RuntimeError("CC_F_SKILL_ROOT is required")
    output = output_dir(args.output)
    exit_code = 1
    server = None
    summary: dict = {"task": "CC-DSH-012-F", "status": "failed"}
    try:
        server, server_payload = start_server(output, args.skip_build, args.retry_delivery)
        checks = run_flow(server_payload, output, args.retry_delivery, args.reconnect)
        checks["expectedClientSha256"] = server_payload["clientHash"]
        required = [
            "emptyState", "firstChainDraft", "firstDelivery", "firstExperienceSaved", "knowledgeFirst",
            "secondRecommendation", "secondRuleFrozen", "secondChainDelivered", "clientSwitch",
            "otherScopeNoRecommendation", "otherChainDelivered", "followupRoundOpened",
            "followupRoundDelivered", "parentPreserved", "sameNameRecords",
        ]
        failed = [name for name in required if name not in checks]
        assertions = ({"servedClientMatchesDisk": checks.get("servedClientSha256") == [server_payload["clientHash"]]}
                      if args.reconnect else business_assertions(checks))
        if args.reconnect:
            failed = [name for name in ("emptyState", "firstChainDraft", "firstDelivery", "reconnect") if name not in checks]
        if args.reconnect:
            reconnect_result = checks.get("reconnect")
            reconnect_result = reconnect_result if isinstance(reconnect_result, dict) else {}
            for key in ("offlineIndicatorVisible", "offlineIndicatorsCleared", "sameSession", "sameDocumentLabel",
                        "reviewedHashUnchanged", "reportHashUnchanged"):
                assertions["reconnect." + key] = reconnect_result.get(key) is True
        if args.retry_delivery:
            retry = checks.get("retryDelivery")
            retry = retry if isinstance(retry, dict) else {}
            assertions["retryApprovedHashUnchanged"] = bool(retry.get("approvedHashBefore")) and retry.get("approvedHashBefore") == retry.get("approvedHashAfter")
            assertions["retryDecisionsUnchanged"] = retry.get("decisionsUnchanged") is True
            assertions["retryNoReanalysis"] = retry.get("analysisCountBefore") == 1 and retry.get("analysisCountAfter") == 1
            assertions["retryFinalPair"] = retry.get("finalPairVisible") is True
        failed.extend(f"assertion:{name}" for name, passed in assertions.items() if not passed)
        page_errors = checks.get("pageErrors", [])
        if "failure" in checks:
            failed.append("uiFailure")
        summary.update({
            "status": "passed" if not failed and not page_errors else "failed",
            "checks": checks, "failedChecks": failed, "assertions": assertions,
            "pageErrors": page_errors,
            "clientSha256": server_payload["clientHash"], "hostHandlers": "real plugin route handlers",
            "hostSha256": hashlib.sha256((PLUGIN_ROOT / "lib/host-api.js").read_bytes()).hexdigest(),
            "transport": "same-origin cookie; isolated HTTP wrapper around real Host RPC/SSE/download/import",
            "analysis": "deterministic plan submitted to real analyze tool; rendering used the real isolated Skill CLI",
            "notVerified": [
                "partial draft remediation in this two-contract chain",
                *([] if args.retry_delivery and all(assertions.get(key) is True for key in (
                    "retryApprovedHashUnchanged", "retryDecisionsUnchanged", "retryNoReanalysis", "retryFinalPair",
                )) else ["approved-plan delivery failure and retry"]),
                *([] if args.reconnect and all(assertions.get("reconnect." + key) is True for key in (
                    "offlineIndicatorVisible", "offlineIndicatorsCleared", "sameSession", "sameDocumentLabel",
                    "reviewedHashUnchanged", "reportHashUnchanged",
                )) else ["browser network interruption and reconnect"]),
                "cold reconnect/restart",
                "real model content quality",
                "native Desktop window chrome and system file picker",
            ],
        })
        exit_code = 0 if summary["status"] == "passed" else 2
    except Exception as error:
        summary["error"] = str(error)
    finally:
        save_json(output / "summary.json", summary)
        if server:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
