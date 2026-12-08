export const css = `
:root { --bg:#0e131e; --card:#161c2a; --raise:#1c2334; --ink:#eef1f7; --muted:#8a93a8; --line:#262e42; --accent:#6f9dff;
  --good:#4cc38a; --fair:#f0b44c; --poor:#f06a5f; --none:#5b6478; --on-accent:#0b1020; }
* { box-sizing:border-box; }
html { color-scheme:dark; }
html[data-theme="light"] { color-scheme:light; --bg:#f7f5f1; --card:#ffffff; --raise:#f3f0ea; --ink:#1f1a26; --muted:#6f6878; --line:#e6e1d8; --accent:#5b2a86;
  --good:#1f8a57; --fair:#c98a14; --poor:#c8443a; --none:#b9b3c0; --on-accent:#fff; }
html[data-theme="light"] header { border-bottom:1px solid var(--line); background:var(--card); max-width:none; padding:18px max(24px, calc((100% - 1072px) / 2)); }
html[data-theme="light"] .school, html[data-theme="light"] .panel, html[data-theme="light"] .item { box-shadow:0 1px 2px rgba(31,26,38,.04); }
.theme .to-dark { display:none; }
html[data-theme="light"] .theme .to-light { display:none; }
html[data-theme="light"] .theme .to-dark { display:inline; }
body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif; }
a { color:inherit; }
header { max-width:1120px; margin:0 auto; padding:28px 24px 0; display:flex; align-items:center; gap:10px; }
header .brand { font:700 22px Georgia,serif; text-decoration:none; margin-right:auto; letter-spacing:-.01em; }
main { max-width:1120px; margin:0 auto; padding:22px 24px 80px; }
h1 { font:700 34px/1.15 Georgia,serif; margin:0; letter-spacing:-.01em; }
h2 { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.12em; color:var(--muted); margin:34px 0 12px; }
.sub { color:var(--muted); margin-top:6px; font-size:14px; }
.sub a { text-decoration:none; }
.sub a:hover { color:var(--ink); }
.crumb { font-size:14px; color:var(--muted); margin-bottom:12px; }
.crumb a { text-decoration:none; }
.crumb a:hover { color:var(--ink); }
.row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.spread { justify-content:space-between; }
.muted { color:var(--muted); }
.url { word-break:break-all; font-size:13px; color:var(--muted); }

.btn, button { font:inherit; font-size:14px; font-weight:600; padding:9px 18px; border-radius:99px; border:1px solid var(--accent); background:var(--accent); color:var(--on-accent); cursor:pointer; text-decoration:none; display:inline-block; }
.btn.ghost, button.ghost { background:transparent; color:var(--ink); border-color:var(--line); }
.btn.ghost:hover, button.ghost:hover { border-color:var(--muted); }
.pills { display:flex; gap:6px; flex-wrap:wrap; }
.pills a { padding:7px 14px; border-radius:99px; text-decoration:none; color:var(--muted); border:1px solid var(--line); font-size:14px; }
.pills a:hover { color:var(--ink); }
.pills a.on { background:var(--accent); border-color:var(--accent); color:var(--on-accent); font-weight:600; }
.pills .n { opacity:.7; margin-left:4px; }

.panel { background:var(--card); border:1px solid var(--line); border-radius:18px; padding:20px; }

.ring { --v:0; --c:var(--none); width:var(--s,64px); height:var(--s,64px); border-radius:50%; flex:none;
  background:radial-gradient(closest-side, var(--card) 79%, transparent 80%), conic-gradient(var(--c) calc(var(--v) * 1%), var(--line) 0);
  display:grid; place-items:center; font:700 calc(var(--s,64px) * .3)/1 Georgia,serif; }
.ring.good { --c:var(--good); } .ring.fair { --c:var(--fair); } .ring.poor { --c:var(--poor); }
.ring.big { --s:132px; }
.ring.live { --c:var(--accent); font:600 13px/1 system-ui,sans-serif; color:var(--muted); animation:pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity:.55; } }
.progress .phase::before { content:''; display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--accent); margin-right:10px; vertical-align:middle; animation:pulse 1.2s ease-in-out infinite; }

.schools { display:grid; grid-template-columns:repeat(auto-fill,minmax(320px,1fr)); gap:14px; }
.school { display:flex; gap:16px; align-items:center; background:var(--card); border:1px solid var(--line); border-radius:18px; padding:18px; text-decoration:none; transition:border-color .15s; }
.school:hover { border-color:var(--accent); }
.school .name { font-weight:650; font-size:16px; }
.school .meta { color:var(--muted); font-size:13px; margin-top:2px; }
.school .go { margin-left:auto; }
.delta { font-size:12px; font-weight:700; margin-left:6px; }
.delta.up { color:var(--good); } .delta.down { color:var(--poor); }

.add { margin-top:14px; }
.add summary { cursor:pointer; color:var(--muted); font-size:14px; list-style:none; display:inline-block; padding:7px 14px; border:1px dashed var(--line); border-radius:99px; }
.add summary:hover { color:var(--ink); }
.add summary::-webkit-details-marker { display:none; }
.add form { display:grid; grid-template-columns:2fr 2fr 1fr 1fr auto; gap:8px; margin-top:12px; }
input, select { font:inherit; font-size:14px; padding:9px 12px; border:1px solid var(--line); border-radius:12px; background:var(--raise); color:var(--ink); min-width:0; }
input:focus, select:focus { outline:none; border-color:var(--accent); }

.hero { display:grid; grid-template-columns:auto 1fr; gap:28px; align-items:center; }
.cats { display:grid; gap:14px; }
.cat .top { display:flex; justify-content:space-between; font-size:14px; margin-bottom:6px; }
.cat .top b { font-family:Georgia,serif; font-size:16px; }
.track { height:8px; background:var(--line); border-radius:99px; overflow:hidden; }
.fill { height:100%; border-radius:99px; background:var(--none); }
.fill.good { background:var(--good); } .fill.fair { background:var(--fair); } .fill.poor { background:var(--poor); }

.progress .phase { font-weight:600; }
.progress .track { margin-top:12px; height:10px; }
.progress .fill { background:var(--accent); transition:width .6s; }
.progress .note { color:var(--muted); font-size:13px; margin-top:12px; }
.feed { list-style:none; margin:14px 0 0; padding:0; font:12px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace; color:var(--muted); max-height:190px; overflow:hidden; }
.feed li { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.feed li:first-child { color:var(--ink); }
.feed li:first-child::before { content:'→  '; color:var(--accent); }
.feed li.bad { color:#d9534f; }
.plain > div + div { margin-top:16px; }
.plain b { display:block; font-size:12px; text-transform:uppercase; letter-spacing:.1em; color:var(--muted); margin-bottom:4px; }
.tech { margin-top:26px; }
.viewer { position:fixed; top:0; right:0; bottom:0; width:min(62vw, 980px); background:var(--card); border-left:1px solid var(--line); box-shadow:-18px 0 40px rgba(0,0,0,.25); display:flex; flex-direction:column; z-index:50; }
.viewer[hidden] { display:none; }
.vbar { display:flex; gap:10px; align-items:center; padding:12px 16px; border-bottom:1px solid var(--line); }
.vname { flex:1; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.viewer iframe { flex:1; border:0; width:100%; background:#fff; }
@media (max-width:760px) { .viewer { width:100vw; } }
.tech summary { cursor:pointer; color:var(--muted); font-size:13px; }
.tech .panel { margin-top:10px; font-size:14px; }
.failed { border-color:var(--poor); }

.list { display:grid; gap:8px; }
.item { display:grid; grid-template-columns:12px 1fr auto; gap:14px; align-items:start; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:14px 16px; text-decoration:none; }
.item:hover { border-color:var(--muted); }
.item .title { font-weight:600; }
.item .summary { color:var(--muted); font-size:14px; margin-top:2px; }
.item .tag { font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); white-space:nowrap; padding-top:3px; }
.dot { width:10px; height:10px; border-radius:50%; margin-top:6px; background:var(--none); }
.dot.pass { background:var(--good); } .dot.warn { background:var(--fair); } .dot.fail { background:var(--poor); }

.status { display:inline-block; font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.08em; padding:4px 10px; border-radius:99px; border:1px solid currentColor; color:var(--none); }
.status.pass { color:var(--good); } .status.warn { color:var(--fair); } .status.fail { color:var(--poor); }
.fix { margin-top:18px; border-left:3px solid var(--accent); padding:4px 0 4px 16px; }
.fix b { display:block; font-size:12px; text-transform:uppercase; letter-spacing:.1em; color:var(--muted); margin-bottom:4px; }
.addr { display:grid; gap:6px; }
.addr div { background:var(--raise); border-radius:12px; padding:10px 14px; }
.addr a { word-break:break-all; font-size:14px; }

.history { display:flex; gap:8px; flex-wrap:wrap; }
.history a { display:flex; align-items:center; gap:8px; padding:6px 12px 6px 6px; border:1px solid var(--line); border-radius:99px; text-decoration:none; font-size:13px; color:var(--muted); }
.history a.on { border-color:var(--accent); color:var(--ink); }
.history .ring { --s:28px; }
.empty { color:var(--muted); padding:30px; text-align:center; border:1px dashed var(--line); border-radius:18px; }

.table-wrap { overflow-x:auto; background:var(--card); border:1px solid var(--line); border-radius:18px; }
table.checklist { width:100%; border-collapse:collapse; font-size:14px; }
.checklist th { text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.1em; color:var(--muted); padding:14px 16px; border-bottom:1px solid var(--line); }
.checklist td { padding:14px 16px; border-bottom:1px solid var(--line); vertical-align:top; }
.checklist tr:last-child td { border-bottom:0; }
.checklist td a { text-decoration:none; font-weight:600; }
.checklist td a:hover { text-decoration:underline; }
.checklist .note { color:var(--muted); font-size:13px; margin-top:3px; font-weight:400; max-width:440px; }
.checklist .ev { font-weight:400; font-size:13px; color:var(--muted); display:inline-block; max-width:230px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; vertical-align:bottom; }
.nowrap { white-space:nowrap; }
.chip { display:inline-block; white-space:nowrap; font-size:12px; font-weight:600; padding:3px 10px; border-radius:99px; background:var(--raise); color:var(--muted); }
.chip.pass { color:var(--good); background:color-mix(in srgb, var(--good) 14%, transparent); }
.chip.warn { color:var(--fair); background:color-mix(in srgb, var(--fair) 16%, transparent); }
.chip.fail { color:var(--poor); background:color-mix(in srgb, var(--poor) 14%, transparent); }
footer a { color:inherit; }
.auth { max-width:440px; margin:8vh auto 0; }
.auth h1 { font-size:40px; }
.stack { display:grid; gap:10px; margin-top:22px; }
.stack input[type=email] { padding:12px 14px; font-size:15px; }
.stack button { padding:12px 18px; }
.alert { background:var(--raise); border:1px solid var(--line); border-radius:12px; padding:10px 14px; margin-top:16px; }
.fine { color:var(--muted); font-size:13px; margin-top:18px; }
.check { display:flex; gap:10px; align-items:center; color:var(--muted); font-size:14px; }
.panel .stack { justify-items:start; margin-top:0; }
button.danger { background:var(--poor); border-color:var(--poor); color:#fff; }
footer { max-width:1120px; margin:0 auto; padding:0 24px 36px; color:var(--muted); font-size:12px; }
@media (max-width:760px) {
  .add form { grid-template-columns:1fr; }
  .hero { grid-template-columns:1fr; justify-items:center; }
  .cats { width:100%; }
  h1 { font-size:28px; }
}
`;
