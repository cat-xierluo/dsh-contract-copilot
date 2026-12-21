export const workbenchVisualCss = `
  .ccp-workbench {
    --ccp-ink: var(--dsw-alias-label-primary, CanvasText);
    --ccp-muted: color-mix(in srgb, var(--dsw-alias-label-secondary, GrayText) 78%, var(--ccp-ink));
    --ccp-paper-surround: color-mix(in srgb, var(--ccp-ink) 4%, var(--dsw-alias-bg-layer-1, Canvas));
    --ccp-surface: var(--dsw-alias-bg-layer-2, Canvas);
    --ccp-hairline: var(--dsw-alias-border-l2, GrayText);
    /* Use different surfaces for navigation, reading and the user's decision. */
    --ccp-brand: var(--dsw-alias-state-business-primary, LinkText);
    --ccp-accent: color-mix(in srgb, var(--ccp-brand) 62%, var(--ccp-ink));
    --ccp-hover: color-mix(in srgb, var(--ccp-ink) 8%, var(--ccp-surface));
    --ccp-selection: color-mix(in srgb, var(--ccp-accent) 16%, var(--ccp-surface));
    --ccp-selection-line: color-mix(in srgb, var(--ccp-accent) 30%, var(--ccp-surface));
    --ccp-quiet: color-mix(in srgb, var(--ccp-ink) 2%, var(--ccp-surface));
    --ccp-success: var(--dsw-alias-state-success-primary, currentColor);
    --ccp-warning: var(--dsw-alias-state-warn-primary, currentColor);
    --ccp-danger: var(--dsw-alias-state-error-primary, currentColor);
    --ccp-line-shadow: color-mix(in srgb, var(--ccp-ink) 15%, transparent);
    --ccp-ease: cubic-bezier(.2, .7, .25, 1);
    --ccp-motion: 180ms;
  }
  .ccp-workbench .ccp-head {
    flex-wrap: wrap;
    background: var(--ccp-surface);
  }
  .ccp-workbench .ccp-heading {
    display: flex;
    flex: 1 1 160px;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .ccp-workbench .ccp-title { font-size: 17px; }
  .ccp-workbench .ccp-head-state { flex: 0 0 auto; }
  .ccp-workbench[data-review-layout="narrow"] .ccp-head-state { display: none; }
  .ccp-workbench .ccp-head-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
    min-width: 0;
    margin-inline-start: auto;
  }
  .ccp-workbench[data-review-layout="narrow"] .ccp-head {
    flex-wrap: nowrap;
    gap: 6px;
    padding: 8px 10px;
  }
  .ccp-workbench[data-review-layout="narrow"] .ccp-heading {
    flex: 1 1 0;
    min-width: 0;
  }
  .ccp-workbench[data-review-layout="narrow"] .ccp-head-actions {
    flex: 0 0 auto;
    flex-wrap: nowrap;
    gap: 2px;
    margin-inline-start: 0;
  }
  .ccp-workbench[data-review-layout="narrow"] .ccp-title { font-size: 15px; }
  .ccp-workbench[data-review-layout="narrow"] .ccp-tool { padding: 4px 5px; font-size: 11px; }
  .ccp-workbench[data-review-layout="narrow"] .ccp-icon-button { min-width: 28px; height: 28px; }
  .ccp-workbench .ccp-icon-button {
    display: grid;
    place-items: center;
    min-width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 8px;
  }
  .ccp-workbench :is(.ccp-tool, .ccp-icon-button, .ccp-record-row) { background: transparent; }
  .ccp-workbench .ccp-tool { color: var(--ccp-muted); }
  .ccp-workbench :is(input[type=checkbox], input[type=radio]) { accent-color:var(--ccp-accent); }
  .ccp-workbench .ccp-tool:not(:disabled):hover { color: var(--ccp-ink); }
  .ccp-workbench :is(.ccp-btn, .ccp-icon-button, .ccp-record-row, .ccp-segment, .ccp-upload, .ccp-file-link, .ccp-clause-link, .ccp-comment-entry) {
    transition: background-color var(--ccp-motion) var(--ccp-ease),
      color var(--ccp-motion) var(--ccp-ease), border-color var(--ccp-motion) var(--ccp-ease),
      box-shadow var(--ccp-motion) var(--ccp-ease);
  }
  .ccp-workbench .ccp-btn:not(.ccp-tool):enabled:hover {
    box-shadow: 0 0 0 1px var(--ccp-line-shadow);
  }
  .ccp-workbench :is(.ccp-tool, .ccp-icon-button, .ccp-clause-link):not(:disabled):hover {
    background-color: var(--ccp-hover);
  }
  .ccp-workbench :is(button, a, input, textarea, select, summary):not(.ccp-docx-word *, .ccp-docx-simple *):focus-visible,
  .ccp-workbench .ccp-upload:has(input:focus-visible) {
    outline: 2px solid var(--ccp-accent);
    outline-offset: 2px;
  }
  .ccp-workbench :is(.ccp-record-row, .ccp-comment-entry, .ccp-comment-mark, .ccp-index-list button, .ccp-segment):focus-visible {
    outline-offset: -2px;
  }
  .ccp-workbench .ccp-nav-strip {
    padding: 6px 12px;
    background: var(--ccp-surface);
  }
  .ccp-workbench .ccp-segments {
    position: relative;
    display: flex;
    padding: 3px;
    border-radius: 10px;
    background: var(--ccp-hover);
  }
  .ccp-workbench .ccp-segments::before {
    content: '';
    position: absolute;
    inset-block: 3px;
    inset-inline-start: 3px;
    width: calc((100% - 6px) / 2);
    border-radius: 8px;
    background: var(--ccp-surface);
    box-shadow: 0 1px 3px var(--ccp-line-shadow);
    pointer-events: none;
    transition: transform var(--ccp-motion) var(--ccp-ease);
    transform: translateX(0);
  }
  .ccp-workbench .ccp-segments[data-side="second"]::before { transform: translateX(100%); }
  .ccp-workbench .ccp-segment {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    padding: 6px 9px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ccp-muted);
    font-size: 12px;
    line-height: 18px;
    text-align: center;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .ccp-workbench .ccp-segment:is(:hover, [aria-selected="true"], [aria-pressed="true"]) { color: var(--ccp-ink); }
  .ccp-workbench .ccp-segment:is([aria-selected="true"], [aria-pressed="true"]) { font-weight: 650; }
  .ccp-workbench .ccp-workbench-body { position:relative; isolation:isolate; }
  .ccp-workbench .ccp-drawer-cover {
    position:absolute; inset:0; z-index:5; appearance:none; margin:0; padding:0; border:0;
    background:color-mix(in srgb,var(--ccp-line-shadow) 75%,transparent);
  }
  .ccp-workbench #ccp-records { background:var(--ccp-quiet); scrollbar-gutter:stable; }
  .ccp-workbench #ccp-records[data-drawer=true] {
    position:absolute; inset:0 auto 0 0; width:min(308px,82%); z-index:6;
    box-shadow:4px 0 20px var(--ccp-line-shadow); border-right:1px solid var(--ccp-hairline);
  }
  .ccp-workbench .ccp-workbench-body [role="separator"]::after {
    content:''; position:absolute; inset:calc(50% - 18px) auto auto -1px; border-radius:3px; width:3px; height:36px;
    background:color-mix(in srgb,var(--ccp-muted) 40%,transparent); pointer-events:none;
  }
  .ccp-workbench .ccp-workbench-body [role="separator"]:is(:hover,:focus-visible)::after { background:var(--ccp-accent); }
  .ccp-workbench .ccp-workbench-body [role="separator"] > span { left:-4px !important; width:10px !important; }
  .ccp-workbench .ccp-workbench-body [role="separator"] [data-divider-line] { left:4px !important; }
  .ccp-workbench .ccp-record-header { position:sticky; top:0; padding-top:10px; background:var(--ccp-quiet); z-index:2; border-bottom:1px solid var(--ccp-hairline); margin:0 0 8px; }
  .ccp-workbench [data-record-id] { scroll-margin-top:138px; }
  .ccp-workbench .ccp-record-list {
    max-width: 780px;
    width: 100%;
    margin-inline: auto;
    animation: ccp-enter var(--ccp-motion) var(--ccp-ease) both;
  }
  .ccp-workbench :is(.ccp-record-controls, .ccp-record-filters) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-block-end: 10px;
  }
  .ccp-workbench .ccp-record-controls input[type="search"] { flex: 1 1 150px; }
  .ccp-workbench .ccp-record-import { width:100%; max-width:100%; order:-1; }
  .ccp-workbench .ccp-record-import .ccp-upload { width:100%; box-sizing:border-box; justify-content:center; }
  .ccp-workbench .ccp-record-filters .ccp-segments { flex:1; }
  .ccp-workbench .ccp-record-filters .ccp-segment { font-size:12px; margin:0; white-space:nowrap; }
  .ccp-workbench .ccp-record-filters > span { white-space:nowrap; }
  .ccp-workbench .ccp-record-row .ccp-tone { font-size:11px; white-space:normal; line-height:1.6; }
  .ccp-workbench .ccp-record-meta time { margin-inline-start:auto; color:var(--ccp-muted); font-size:11px; font-variant-numeric:tabular-nums; }
  .ccp-workbench .ccp-record-client { color:var(--ccp-muted); font-size:12px; display:block; margin-block:3px 6px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .ccp-workbench .ccp-record-filters .ccp-segments {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    max-width: 100%;
  }
  .ccp-workbench .ccp-record-filters .ccp-segment { padding-inline: 6px; }
  .ccp-workbench .ccp-record-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    color:var(--ccp-ink);
    margin:0; padding:10px !important; line-height:1.5; font-size:13px;
    align-items: center;
    gap: 9px;
    border: 1px solid transparent;
    box-sizing: border-box;
  }
  .ccp-workbench .ccp-record-row:hover { background-color: var(--ccp-hover); }
  .ccp-workbench .ccp-record-row[aria-pressed="true"] {
    border-color: var(--ccp-selection-line);
    background-color: var(--ccp-selection);
  }
  .ccp-workbench .ccp-record-row[aria-pressed=true] .ccp-record-name {
    color: var(--ccp-accent);
    font-weight: 680;
  }
  .ccp-workbench .ccp-record-name {
    display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical;
    padding-right:26px; overflow:hidden; overflow-wrap:anywhere;
    text-overflow:ellipsis;
    font-weight: 550;
  }
  .ccp-workbench .ccp-record-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 8px; }
  .ccp-workbench .ccp-record-identity { color: var(--ccp-muted); font-size: 11px; }
  .ccp-workbench .ccp-file-mark {
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 32px;
    flex: 0 0 auto;
    border: 1px solid var(--ccp-hairline);
    border-radius: 7px;
    background: var(--ccp-surface);
    color: var(--ccp-accent);
  }
  .ccp-workbench .ccp-file-mark::before {
    content: '';
    width: 11px;
    height: 14px;
    border: 1px solid currentColor;
    border-radius: 2px;
    background: repeating-linear-gradient(currentColor 0 1px, transparent 1px 3px) center / 5px 6px no-repeat;
  }
  .ccp-workbench .ccp-tone {
    --ccp-tone: var(--ccp-muted);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: 0 0 auto;
    padding: 2px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ccp-tone) 11%, var(--ccp-surface));
    color: var(--ccp-ink);
    font-size: 12px;
    font-weight: 560;
    line-height: 17px;
  }
  .ccp-workbench [data-tone="accent"] { --ccp-tone: var(--ccp-accent); }
  .ccp-workbench [data-tone="success"] { --ccp-tone: var(--ccp-success); }
  .ccp-workbench [data-tone="warning"] { --ccp-tone: var(--ccp-warning); }
  .ccp-workbench [data-tone="danger"] { --ccp-tone: var(--ccp-danger); }
  .ccp-workbench .ccp-tone::before {
    content: '';
    width: 5px;
    height: 5px;
    border-radius: 50%;
    flex: 0 0 auto;
    background: var(--ccp-tone);
  }
  .ccp-workbench .ccp-upload {
    position: relative;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 7px;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .ccp-workbench .ccp-upload:hover { box-shadow: 0 0 0 2px var(--ccp-line-shadow); }
  .ccp-workbench .ccp-upload:has(input:disabled) { opacity: .55; cursor: default; }
  .ccp-workbench .ccp-upload input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: inherit;
  }
  .ccp-workbench .ccp-upload-state { display: block; margin-block-start: 6px; }
  .ccp-workbench [hidden] { display:none !important; }
  .ccp-workbench .ccp-reader-host { min-width:0; container:reader / inline-size; }
  .ccp-workbench .ccp-reader-host [data-document-reader] > div:first-child {
    flex:0 0 auto; padding:5px 10px; margin:0 !important; border-block-end:1px solid var(--ccp-hairline);
    background:var(--ccp-surface); border-radius:10px 10px 0 0; gap:4px !important;
  }
  .ccp-workbench .ccp-reader-host [data-document-reader] > div:first-child > span:first-child {
    flex:1 1 auto; color:var(--ccp-ink) !important; font-size:13px; font-weight:640;
  }
  .ccp-workbench .ccp-reader-actions { display:flex; align-items:center; flex-wrap:wrap; justify-content:flex-end; margin-inline-start:auto; gap:2px; }
  .ccp-workbench .ccp-reader-actions > * { white-space:nowrap; text-decoration:none; }
  .ccp-workbench .ccp-locate-current { max-width:160px; overflow:hidden; text-overflow:ellipsis; }
  .ccp-workbench .ccp-engine-reader { display:flex; flex:1 1 0; flex-direction:column; min-height:0; min-width:0; }
  .ccp-workbench .ccp-paper-row { display:flex; min-height:0; min-width:0; flex:1 1 0; }
  .ccp-workbench .ccp-engine-reader [data-review-scroll] {
    min-width:0; overflow-anchor:none; scrollbar-gutter:stable;
    background:var(--ccp-paper-surround); border-radius:2px; scroll-behavior:auto;
  }
  .ccp-workbench [data-docx-page-surface] { box-shadow:0 1px 4px var(--ccp-line-shadow); }
  .ccp-workbench .ccp-engine-tools, .ccp-workbench .ccp-engine-find {
    display:flex; align-items:center; flex:0 0 auto; flex-wrap:wrap; gap:4px 10px; padding:5px 10px;
    background:var(--ccp-surface); color:var(--ccp-muted); font-size:12px; border-top:1px solid var(--ccp-hairline);
  }
  .ccp-workbench .ccp-engine-find { border:0; border-bottom:1px solid var(--ccp-hairline); }
  .ccp-workbench .ccp-engine-tools { border-radius:0 0 10px 10px; }
  .ccp-workbench :is(.ccp-engine-tools,.ccp-engine-find) :is(form, label, .ccp-zoom) {
    display:flex; align-items:center; gap:4px; min-width:0;
  }
  .ccp-workbench :is(.ccp-engine-tools,.ccp-engine-find) input {
    min-width:0; padding:3px 5px; border:1px solid var(--ccp-hairline); border-radius:5px;
    font:inherit; color:var(--ccp-ink); background:var(--ccp-surface);
  }
  .ccp-workbench .ccp-engine-tools input[type="number"] { width:3.4em; appearance:textfield; text-align:center; }
  .ccp-workbench .ccp-engine-tools input::-webkit-inner-spin-button { appearance:none; }
  .ccp-workbench .ccp-engine-tools input::placeholder { color:var(--ccp-ink); opacity:1; }
  .ccp-workbench .ccp-engine-find input { width:min(220px,46cqw); }
  .ccp-workbench .ccp-engine-find button { flex-shrink:0; }
  .ccp-workbench .ccp-zoom { margin-inline-start:auto; }
  .ccp-workbench .ccp-zoom select { background:var(--ccp-paper-surround); padding:4px; color:var(--ccp-ink); border:0; border-radius:5px; font:inherit; }
  .ccp-workbench :is(.ccp-engine-tools,.ccp-engine-find,.ccp-notes-head) button { font-size:12px; margin:0; padding:3px 6px; }
  .ccp-workbench :is(.ccp-notes-head,.ccp-zoom) button {
    cursor:pointer; background:transparent; color:var(--ccp-ink); border-radius:6px; border:0; min-width:25px; height:26px; font-size:16px;
  }
  .ccp-workbench :is(.ccp-notes-head,.ccp-zoom) button:not(:disabled):hover { background:var(--ccp-hover); }
  .ccp-workbench .ccp-zoom button:disabled { opacity:.45; }
  @container reader (max-width:500px) {
    .ccp-workbench .ccp-reader-host [data-document-reader] > div:first-child { padding:4px 6px; }
    .ccp-workbench .ccp-reader-actions .ccp-sub { padding:4px 5px; margin:0; }
    .ccp-workbench .ccp-locate-current { max-width:100px; }
    .ccp-workbench .ccp-engine-tools { padding:4px; gap:3px; }
  }
  @container reader (max-width:385px) {
    .ccp-workbench .ccp-reader-actions { flex:1 1 100%; justify-content:space-between; }
    .ccp-workbench .ccp-locate-current { max-width:42%; margin-right:auto; }
    .ccp-workbench .ccp-reader-host [data-document-reader] > div:first-child > span:first-child { padding-inline:5px; }
  }
  .ccp-workbench .ccp-engine-status, .ccp-workbench [data-review-engine-failure] { margin:8px 10px; }
  .ccp-workbench [data-review-engine-failure] button { margin-inline-end:8px; }
  .ccp-workbench .ccp-comment-return { display:flex; align-items:center; justify-content:space-between; gap:8px; color:var(--ccp-muted); }
  .ccp-workbench .ccp-engine-viewport { position:relative; display:flex; flex:1 1 0; min-height:0; min-width:0; }
  .ccp-workbench .ccp-engine-viewport[hidden] { display:none; }
  .ccp-workbench .ccp-comment-mark-layer { position:relative; flex:0 0 0; pointer-events:none; overflow:hidden; user-select:none; }
  .ccp-workbench .ccp-engine-viewport[data-has-comments=true] .ccp-comment-mark-layer { flex-basis:24px; }
  .ccp-workbench .ccp-comment-mark-group { position:absolute; display:flex; gap:3px; max-width:100%; }
  .ccp-workbench .ccp-comment-mark {
    pointer-events:auto; display:inline-flex; align-items:center; justify-content:center; width:20px; height:20px; padding:0;
    box-sizing:border-box; flex:0 0 20px; margin:0; border:1px solid var(--ccp-hairline); border-radius:5px; background:var(--ccp-surface); color:var(--ccp-muted); font-size:11px; line-height:1;
    cursor:pointer; user-select:none;
  }
  .ccp-workbench .ccp-comment-mark:hover { background:var(--ccp-hover); }
  .ccp-workbench .ccp-stage-card {
    background: var(--ccp-quiet);
  }
  .ccp-workbench .ccp-stage-card[data-tone="danger"] {
    background: color-mix(in srgb, var(--ccp-danger) 6%, var(--ccp-surface));
  }
  .ccp-workbench :is(.ccp-stage-head, .ccp-section-head, .ccp-finding-head) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .ccp-workbench .ccp-stage-title { font-size: 14px; font-weight: 650; }
  .ccp-workbench .ccp-section-head { flex-wrap: wrap; }
  .ccp-workbench .ccp-finding-card {
    padding: 10px;
    margin-block-start: 8px;
    border: 1px solid var(--ccp-hairline);
    border-radius: 9px;
    background: var(--ccp-surface);
    font-size: 13px;
    line-height: 1.5;
    overflow-wrap: anywhere;
    transition: border-color var(--ccp-motion) var(--ccp-ease), background-color var(--ccp-motion) var(--ccp-ease);
  }
  .ccp-workbench .ccp-finding-card:is([data-inspected="true"], :focus-within) {
    border-color: color-mix(in srgb, var(--ccp-accent) 50%, var(--ccp-hairline));
  }
  .ccp-workbench .ccp-clause-link {
    min-width: 0;
    max-width: 100%;
    padding: 4px 6px;
    margin-inline-start: -6px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ccp-ink);
    text-align: start;
    font-size: inherit;
    font-weight: 650;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .ccp-workbench .ccp-clause-link:hover { text-decoration: underline; }
  .ccp-workbench .ccp-suggestion {
    padding: 6px 8px;
    margin-block: 6px;
    border-radius: 6px;
    background: var(--ccp-paper-surround);
  }
  .ccp-workbench .ccp-draft-strip {
    margin-block-end: 8px;
    padding: 8px 10px;
    border: 1px solid var(--ccp-hairline);
    border-radius: 10px;
    background: var(--ccp-surface);
  }
  .ccp-workbench .ccp-draft-strip-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-block-end: 6px;
  }
  .ccp-workbench .ccp-draft-strip-head .ccp-stage-title { font-size: 12px; }
  .ccp-workbench .ccp-draft-strip-head .ccp-tone { font-size: 11px; padding: 1px 7px; }
  .ccp-workbench .ccp-draft-files {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
  }
  .ccp-workbench .ccp-draft-files .ccp-file-link {
    min-height: 30px;
    justify-content: center;
    padding: 4px 6px;
    font-size: 12px;
  }
  .ccp-workbench .ccp-draft-files .ccp-download-mark { display: none; }
  .ccp-workbench { container: ccp / inline-size; }
  .ccp-workbench .ccp-identity { min-width:0; }
  .ccp-workbench .ccp-title { display:block; }
  .ccp-workbench .ccp-meta { color:var(--ccp-muted); font-size:12px; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; margin-top:3px; }
  .ccp-workbench .ccp-count { min-width:96px; font-size:12px; font-weight:600; margin-inline-end:12px; }
  .ccp-workbench[data-reviewing=true] .ccp-title { font-size:18px; line-height:1.45; }
  .ccp-workbench[data-reviewing=true] .ccp-nav-strip { padding:5px 14px; }
  .ccp-workbench .ccp-sub, .ccp-workbench .ccp-primary {
    appearance:none; color:var(--ccp-muted); background:none; font:inherit; font-size:13px;
    border:0; border-radius:7px; padding:6px 8px; cursor:pointer; line-height:20px;
    transition:background var(--ccp-motion), box-shadow var(--ccp-motion);
  }
  .ccp-workbench .ccp-sub:not(:disabled):hover { background:var(--ccp-hover); color:var(--ccp-ink); }
  .ccp-workbench .ccp-sub:not(:disabled):is([aria-pressed=true],[aria-expanded=true]) {
    background:var(--ccp-hover); color:var(--ccp-ink); box-shadow:inset 0 0 0 1px var(--ccp-hairline);
  }
  .ccp-workbench .ccp-sub:is(.ccp-clause-link,.ccp-locate-current) { color:var(--ccp-accent); }
  .ccp-workbench .ccp-primary { background:var(--dsw-alias-button-primary-fill,ButtonFace); color:var(--dsw-alias-label-primary-inverted,ButtonText); font-weight:600; padding:8px 14px; }
  .ccp-workbench .ccp-primary:enabled:hover { box-shadow:0 2px 6px var(--ccp-line-shadow); }
  .ccp-workbench :is(.ccp-sub,.ccp-primary):disabled { opacity:.46;cursor:default; }
  .ccp-workbench .ccp-index { display:none; flex:0 0 206px; flex-direction:column; min-width:0; border-right:1px solid var(--ccp-hairline); }
  .ccp-workbench .ccp-index-head, .ccp-workbench .ccp-toolbar { display:flex; flex-wrap:wrap; gap:6px; align-items:center; justify-content:space-between; padding:8px 12px; border-bottom:1px solid var(--ccp-hairline); font-size:14px; }
  .ccp-workbench .ccp-index-list { padding:8px; overflow:auto; font-size:13px; }
  .ccp-workbench .ccp-index-list button {
    padding:13px 12px; display:block; border:0; width:100%; border-radius:10px; background:transparent; color:inherit;
    margin-bottom:4px; text-align:left; font-size:13px; overflow-wrap:anywhere; line-height:1.6; cursor:pointer; transition:background-color var(--ccp-motion);
  }
  .ccp-workbench .ccp-index-list button:hover { background:var(--ccp-hover); }
  .ccp-workbench .ccp-index-list button[aria-pressed=true] { background:var(--ccp-selection); color:var(--ccp-ink); }
  .ccp-workbench .ccp-index-list button span, .ccp-workbench .ccp-dim { display:block; font-size:12px; color:var(--ccp-muted); }
  .ccp-workbench .ccp-index-list button[aria-pressed=true] span { color:var(--ccp-accent); font-weight:600; }
  .ccp-workbench .ccp-index-list button b { display:block; margin-top:5px; font-weight:600; }
  .ccp-workbench .ccp-desk { flex:1; display:flex; flex-direction:column; min-height:0; min-width:0; line-height:1.6; font-size:14px; }
  .ccp-workbench [data-review-operations] { container:inspector / size; min-width:0; }
  .ccp-workbench .ccp-desk > .ccp-index { flex:0 1 clamp(146px,24cqh,216px); min-height:96px; border-right:0; border-bottom:1px solid var(--ccp-hairline); }
  .ccp-workbench .ccp-picker { display:flex; align-items:center; min-width:0; flex:1; gap:3px; }
  .ccp-workbench .ccp-picker select {
    border:0; color:var(--ccp-accent); background:var(--ccp-selection); border-radius:7px; min-width:0; padding:8px 6px; font-size:13px; font-weight:550;
  }
  .ccp-workbench .ccp-picker select { flex:1; width:0; }
  .ccp-workbench .ccp-desk-nav {
    flex:0 0 auto; display:flex; justify-content:flex-end; align-items:center;
    gap:6px; padding:6px 12px; border-bottom:1px solid var(--ccp-hairline);
  }
  .ccp-workbench .ccp-desk-nav button { white-space:nowrap; }
  .ccp-workbench .ccp-detail { overflow-anchor:none; flex:1; min-height:0; overflow:auto; padding:12px 16px; overflow-wrap:anywhere; overscroll-behavior:contain; outline:none; }
  .ccp-workbench .ccp-detail-body { animation:ccp-enter var(--ccp-motion) var(--ccp-ease) both; }
  .ccp-workbench .ccp-detail .ccp-clause { color:var(--ccp-accent); font-size:13px; flex:1; min-width:0; }
  .ccp-workbench .ccp-detail h2 { color:inherit; font-size:18px; font-weight:650; line-height:1.45; margin:7px 0 8px; }
  .ccp-workbench .ccp-detail p { margin:6px 0; }
  .ccp-workbench .ccp-recommendation { margin-block:8px 5px; white-space:pre-wrap; overflow-wrap:anywhere; }
  .ccp-workbench .ccp-proposed-text { margin-block:4px; color:var(--ccp-muted); font-size:13px; }
  .ccp-workbench .ccp-proposed-text summary { color:var(--ccp-muted); }
  .ccp-workbench .ccp-amend { margin:9px 0 5px; padding:8px 10px; background:var(--ccp-paper-surround); border-radius:6px; font-size:13px; }
  .ccp-workbench .ccp-evidence { margin-block:7px; }
  .ccp-workbench .ccp-evidence-item { margin-block:5px; border-top:1px solid var(--ccp-hairline); padding-top:5px; }
  .ccp-workbench .ccp-evidence-item summary { color:var(--ccp-ink); }
  .ccp-workbench .ccp-evidence-preview { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; color:var(--ccp-muted); font-weight:400; line-height:1.55; }
  .ccp-workbench .ccp-evidence-full { padding-block:4px 6px; white-space:pre-wrap; }
  .ccp-workbench .ccp-detail details:not(.ccp-disclosure) { border-top:1px solid var(--ccp-hairline); padding:10px 0 3px; font-size:13px; }
  .ccp-workbench .ccp-detail summary { font-weight:600; cursor:pointer; }
  .ccp-workbench .ccp-detail textarea { resize:vertical; }
  .ccp-workbench .ccp-actions { border-top:1px solid var(--ccp-hairline); padding:8px 14px 11px; display:grid; gap:7px; flex-shrink:0; max-height:55%; overflow:auto; }
  .ccp-workbench .ccp-actions .ccp-disposition-grid { margin-top:0; gap:6px; }
  .ccp-workbench .ccp-actions .ccp-choice { font-size:13px; min-height:36px; transition:background var(--ccp-motion),border-color var(--ccp-motion); }
  .ccp-workbench .ccp-caution { background:color-mix(in srgb,var(--ccp-warning) 10%,var(--ccp-surface)); display:block; padding:8px; border-radius:6px; font-size:13px; overflow-wrap:anywhere; }
  .ccp-workbench .ccp-omissions { display:block; margin:5px 0; }
  .ccp-workbench .ccp-summary button { border:0; background:none; display:flex; width:100%; border-bottom:1px solid var(--ccp-hairline); gap:8px; padding:12px 2px; justify-content:space-between; text-align:left; color:inherit; font-size:13px; cursor:pointer; }
  .ccp-workbench .ccp-summary button:hover { color:var(--ccp-accent); }
  .ccp-workbench .ccp-summary strong { flex-shrink:0; }
  @container inspector (min-width:310px) and (min-height:660px) {
    .ccp-workbench .ccp-index { display:flex; }
    .ccp-workbench .ccp-desk[data-compact=false]:has(> .ccp-index) .ccp-picker { display:none; }
    .ccp-workbench .ccp-desk:has(> .ccp-index) .ccp-desk-nav { padding-block:2px; }
  }
  @container inspector (max-width:325px) {
    .ccp-workbench .ccp-desk-nav { padding-inline:6px; gap:2px; }
    .ccp-workbench .ccp-desk-nav .ccp-sub { font-size:12px; padding-inline:4px; }
    .ccp-workbench .ccp-detail { padding-inline:12px; }
  }
  @container ccp (max-width:620px) {
    .ccp-workbench[data-reviewing=true] .ccp-head { flex-wrap:nowrap; padding-block:6px; gap:6px; }
    .ccp-workbench[data-reviewing=true] .ccp-heading { flex:1 1 0; }
    .ccp-workbench[data-reviewing=true] .ccp-head-actions { flex:0 0 auto; }
    .ccp-workbench[data-reviewing=true] .ccp-count { display:none; }
    .ccp-workbench[data-reviewing=true] .ccp-title { font-size:15px; }
    .ccp-workbench .ccp-detail { padding:10px 14px; }
    .ccp-workbench .ccp-detail h2 { font-size:16px; margin-block:5px; }
  }
  @media (max-height:690px) {
    .ccp-workbench .ccp-actions { gap:4px; padding-block:5px; }
    .ccp-workbench .ccp-actions :is(.ccp-choice,.ccp-primary) { min-height:32px; padding-block:4px; }
    .ccp-workbench .ccp-detail { padding-block:7px; }
  }
  .ccp-workbench .ccp-disposition-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    margin-block-start: 8px;
  }
  .ccp-workbench .ccp-choice {
    min-height: 32px;
    padding: 5px 7px;
    border: 1px solid var(--ccp-hairline);
    border-radius: 7px;
    background: var(--ccp-surface);
    color: var(--ccp-ink);
    font-size: 12px;
    line-height: 1.35;
    text-align: center;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .ccp-workbench .ccp-choice[aria-pressed=false]:enabled:hover { background-color: var(--ccp-hover); }
  .ccp-workbench .ccp-choice[aria-pressed="true"] {
    border-color: var(--ccp-accent);
    background: var(--ccp-selection);
    color: var(--ccp-accent);
    font-weight: 650;
  }
  .ccp-workbench .ccp-choice[aria-pressed=true]::before {
    content: "";
    display: inline-block;
    width: .32em;
    height: .62em;
    border: solid currentColor;
    border-width: 0 2px 2px 0;
    margin-inline-end: .6em;
    transform: translateY(-.06em) rotate(45deg);
  }
  .ccp-workbench .ccp-choice:disabled { opacity: .55; cursor: default; }
  .ccp-workbench .ccp-decision-fields {
    display: grid;
    grid-template-columns: minmax(58px, 88px) minmax(0, 1fr);
    gap: 6px;
    margin-block-start: 6px;
  }
  .ccp-workbench .ccp-decision-readonly {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 9px;
    margin-block-start: 8px;
    font-size: 12px;
  }
  .ccp-workbench .ccp-source-bar {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-block-end: 6px;
    padding: 6px 8px;
    border: 1px solid color-mix(in srgb, var(--ccp-accent) 30%, var(--ccp-hairline));
    border-radius: 9px;
    background: var(--ccp-selection);
  }
  .ccp-workbench .ccp-source-bar-copy {
    display: grid;
    gap: 2px;
    min-width: 0;
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .ccp-workbench .ccp-source-bar-actions { display: flex; flex-wrap: wrap; gap: 5px; }
  .ccp-workbench .ccp-review-meter {
    height: 4px;
    margin-block: 4px;
    overflow: hidden;
    border-radius: 99px;
    background: var(--ccp-hover);
  }
  .ccp-workbench [data-ccp-review-progress] {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--ccp-accent);
    transition: width var(--ccp-motion) var(--ccp-ease);
  }
  .ccp-workbench .ccp-output-actions { margin-block-start: 8px; }
  .ccp-workbench .ccp-draft-stats { margin: 0 0 6px; }
  .ccp-workbench .ccp-delivery-files { display: grid; gap: 6px; }
  .ccp-workbench .ccp-file-link {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid var(--ccp-hairline);
    color: var(--ccp-ink);
    text-decoration: none;
    overflow-wrap: anywhere;
  }
  .ccp-workbench .ccp-file-link:hover { background: var(--ccp-hover); }
  .ccp-workbench .ccp-file-link[data-primary="true"] {
    border-color: color-mix(in srgb, var(--ccp-accent) 28%, var(--ccp-hairline));
    background: var(--ccp-selection);
    color: var(--ccp-ink);
    font-weight: 630;
  }
  .ccp-workbench .ccp-file-link .ccp-file-mark { width: 23px; height: 26px; }
  .ccp-workbench .ccp-download-mark { margin-inline-start: auto; color: inherit; }
  .ccp-workbench .ccp-file-actions:not(:empty) { display: flex; flex-wrap: wrap; gap: 3px; margin-block-start: 4px; }
  .ccp-workbench .ccp-disclosure > summary { cursor: pointer; font-weight: 570; }
  .ccp-workbench .ccp-disclosure > summary::marker { color: var(--ccp-muted); }
  .ccp-workbench .ccp-notes {
    display:flex; flex:1 1 0; flex-direction:column; min-width:0; min-height:0;
    color:var(--ccp-ink); font-size:13px; line-height:1.55; background:var(--ccp-paper-surround);
  }
  .ccp-workbench .ccp-notes-head, .ccp-workbench .ccp-notes-footer {
    flex:0 0 auto; display:flex; align-items:center; justify-content:space-between; gap:4px;
    padding:6px 9px; background:var(--ccp-surface); border-bottom:1px solid var(--ccp-hairline);
  }
  .ccp-workbench .ccp-notes-head strong span { color:var(--ccp-muted); font-weight:500; font-variant-numeric:tabular-nums; }
  .ccp-workbench .ccp-notes-head > div { display:flex; }
  .ccp-workbench .ccp-notes-footer { border-top:1px solid var(--ccp-hairline); border-bottom:none; }
  .ccp-workbench .ccp-notes-list { flex:1; min-height:0; overflow:auto; padding:8px; overscroll-behavior:contain; overflow-anchor:none; }
  .ccp-workbench .ccp-notes-footer .ccp-primary { margin-inline-start:auto; }
  .ccp-workbench .ccp-notes-list article + article { margin-top:8px; }
  .ccp-workbench .ccp-comment-entry {
    display:block; width:100%; margin:0; padding:10px; cursor:pointer; color:inherit; font:inherit;
    line-height:1.55; text-align:left; background:var(--ccp-surface); overflow-wrap:anywhere; box-sizing:border-box;
    border:1px solid var(--ccp-hairline); border-radius:9px; box-shadow:0 1px 2px color-mix(in srgb,var(--ccp-ink) 5%,transparent);
  }
  .ccp-workbench .ccp-comment-entry:hover { background:var(--ccp-hover); }
  .ccp-workbench .ccp-comment-entry[aria-current=location] {
    border-color:var(--ccp-selection-line);
  }
  .ccp-workbench .ccp-comment-entry[aria-pressed=true], .ccp-workbench .ccp-finding-card[data-inspected=true] {
    border-color:var(--ccp-selection-line);
    background:color-mix(in srgb, var(--ccp-accent) 7%, var(--ccp-surface));
  }
  .ccp-workbench .ccp-comment-entry[aria-current=location] .ccp-note-byline b {
    background:var(--ccp-selection); color:var(--ccp-accent);
  }
  .ccp-workbench .ccp-comment-entry[aria-pressed=true] .ccp-note-byline b {
    background:var(--ccp-accent); color:var(--ccp-surface);
  }
  .ccp-workbench .ccp-note-byline { display:flex; align-items:center; gap:6px; margin-bottom:5px; font-size:12px; }
  .ccp-workbench .ccp-note-byline b {
    flex:0 0 20px; display:grid; place-items:center; height:20px; background:var(--ccp-hover); color:var(--ccp-muted); border-radius:6px;
  }
  .ccp-workbench .ccp-note-byline strong { white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
  .ccp-workbench .ccp-note-text { white-space:pre-wrap; }
  .ccp-workbench .ccp-comment-entry[aria-pressed=false] .ccp-note-text {
    display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden;
  }
  .ccp-workbench .ccp-comment-entry :is(time,.ccp-note-result) { display:block; color:var(--ccp-muted); font-size:12px; margin-block:4px; }
  .ccp-workbench .ccp-comment-mark[aria-pressed=true]:focus-visible { outline-color:var(--ccp-ink); outline-offset:0; }
  .ccp-workbench .ccp-comment-mark[aria-pressed=true] { background:var(--ccp-accent); border-color:var(--ccp-accent); color:var(--ccp-surface); }
  .ccp-workbench .ccp-setup-next { margin-bottom:6px; }
  .ccp-workbench .ccp-setup { line-height:1.5; }
  .ccp-workbench .ccp-setup h3 { margin:0 0 10px; }
  .ccp-workbench .ccp-required-fields { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:10px; }
  .ccp-workbench .ccp-required-fields label:last-child { grid-column:1 / -1; }
  .ccp-workbench .ccp-setup :is(input,select,textarea,summary) { scroll-margin-block:24px 120px; }
  .ccp-workbench .ccp-setup-submit {
    position:sticky; inset-block-end:-14px; background:var(--ccp-surface); border-top:1px solid var(--ccp-hairline);
    padding:7px 0; margin-top:9px; z-index:1;
  }
  .ccp-workbench #ccp-setup-help .ccp-sub { padding:0 0 6px; margin:0; text-align:start; font-size:12px; line-height:1.5; }
  .ccp-workbench .ccp-setup-submit > .ccp-btn { width:100%; margin:0; }
  .ccp-workbench .ccp-setup .ccp-btn:disabled { cursor:default !important; opacity:.58; }
  @container inspector (max-height:350px) { .ccp-workbench .ccp-setup-submit { position:static; } }
  @container inspector (max-width:315px) { .ccp-workbench .ccp-required-fields { grid-template-columns:1fr; } }
  .ccp-workbench .ccp-location-notice { color:var(--ccp-muted); padding:4px 8px; font-size:12px; }
  .ccp-workbench .ccp-result-nav { display:flex; flex:0 0 auto; flex-wrap:wrap; gap:4px; padding:6px; border-bottom:1px solid var(--ccp-hairline); }
  .ccp-workbench .ccp-result-nav button {
    font:inherit; font-size:13px; font-weight:550; flex:1 0 auto; color:var(--ccp-muted); background:none; cursor:pointer;
    border:0; border-radius:7px; padding:7px 4px; margin:0; transition:background var(--ccp-motion);
  }
  .ccp-workbench .ccp-result-nav button:hover { background:var(--ccp-hover); }
  .ccp-workbench .ccp-result-nav button[aria-pressed=true] {
    background:var(--ccp-selection); color:var(--ccp-accent); font-weight:650;
  }
  @media (forced-colors: active) {
    .ccp-workbench :is(button[aria-pressed=true],button[aria-selected=true],button[aria-current=location]) {
      outline: 1px solid Highlight; outline-offset:-1px;
    }
  }
  .ccp-workbench .ccp-pending-lessons { font-variant-numeric:tabular-nums; color:var(--ccp-accent); }
  .ccp-workbench .ccp-rule-origin [role=status] { padding:10px 12px; border-radius:8px; background:var(--ccp-paper-surround); line-height:1.7; }
  .ccp-workbench .ccp-rule-origin .ccp-sub { padding-inline:0; }
  .ccp-workbench .ccp-clause-actions { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:6px 0; }
  .ccp-workbench .ccp-clause-actions button { padding:4px 0; text-align:start; }
  .ccp-workbench .ccp-narrow-progress { min-width:0; color:var(--ccp-muted); font-size:11px; line-height:18px; }
  .ccp-workbench[data-review-layout="narrow"] .ccp-count { display:none; }
  .ccp-workbench[data-review-layout="narrow"] .ccp-nav-strip { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:5px 10px; }
  .ccp-workbench[data-review-layout="narrow"] .ccp-nav-strip .ccp-segments { flex:0 0 150px; }
  .ccp-workbench [data-cc-flash] { outline: 2px solid var(--ccp-accent, #1f6feb); outline-offset: 2px; border-radius: 2px;
    transition: outline-color .3s ease; }
  .ccp-workbench :is(.ccp-knowledge-body, .ccp-notes, .ccp-notice) {
    animation: ccp-enter var(--ccp-motion) var(--ccp-ease) both;
  }
  @keyframes ccp-enter { from { opacity: .35; } to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) {
    .ccp-workbench { --ccp-motion: 0ms; }
    .ccp-workbench :is(.ccp-record-list, .ccp-knowledge-body, .ccp-notes, .ccp-notice) { animation: none; }
  }
`
