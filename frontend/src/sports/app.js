import './style.css';
import { DEMO_MATCHES, STATUS, TEAMS } from './data.js';
import { calculateStandingsDetails } from './standings.js';
import { compareStandings, createStandingsSnapshot } from './snapshots.js';
import { recordMatchRevision, restoreMatchesToFrozenInput } from './revisions.js';

const MATCH_STORAGE_KEY = 'soccer-pulse-demo-v2';
const SNAPSHOT_STORAGE_KEY = 'soccer-pulse-snapshots-v1';
const root = document.querySelector('#sports-app');

let activeFilter = 'all';
let activeRound = 4;
let activeStandingsView = 'current';
let editingMatchId = null;
let selectedSnapshotId = null;
let matches = loadMatches();
let snapshots = loadSnapshots();
let toastTimer;

ensureSeedSnapshots();

root.innerHTML = `
  <div class="sports-shell">
    <header class="sports-nav">
      <a class="sports-brand" href="#top" aria-label="SoccerPulse — về đầu trang"><span class="sports-brand__mark" aria-hidden="true">S</span><span>Soccer<span>Pulse</span></span></a>
      <nav aria-label="Điều hướng chính"><a href="#matches">Trận đấu</a><a href="#standings">Bảng xếp hạng</a><a href="#history">Lịch sử</a></nav>
      <button class="button button--ghost" id="reset-demo" type="button"><span aria-hidden="true">↻</span> Đặt lại demo</button>
    </header>

    <section class="hero" id="top">
      <div class="hero__copy">
        <p class="eyebrow"><span></span> Trung tâm điều hành giải đấu</p>
        <h1>Saigon Community<br /><em>Cup 2026</em></h1>
        <p class="hero__lead">Quản lý kết quả, áp dụng luật xếp hạng nhất quán và lưu lại mọi bảng xếp hạng đã công bố.</p>
        <div class="hero__meta"><span>Vòng 4 / 7</span><span>•</span><span>03 tháng 12, 2026</span></div>
      </div>
      <div class="hero__orb" aria-hidden="true"><span class="hero__ball">⚽</span><span class="hero__ring hero__ring--one"></span><span class="hero__ring hero__ring--two"></span></div>
    </section>

    <section class="summary" aria-label="Tổng quan giải đấu">
      <article><span class="summary__icon summary__icon--teams">◆</span><div><strong>8</strong><span>Đội tham dự</span></div></article>
      <article><span class="summary__icon summary__icon--finished">✓</span><div><strong id="confirmed-count">0</strong><span>Đã xác nhận</span></div></article>
      <article><span class="summary__icon summary__icon--live">●</span><div><strong id="live-count">0</strong><span>Đang diễn ra</span></div></article>
      <article><span class="summary__icon summary__icon--pending">!</span><div><strong id="awaiting_confirmation-count">0</strong><span>Chờ xác nhận</span></div></article>
      <article><span class="summary__icon summary__icon--scheduled">◷</span><div><strong id="scheduled-count">0</strong><span>Chưa đá</span></div></article>
    </section>

    <section class="snapshot-status" aria-label="Snapshot mới nhất">
      <div class="snapshot-status__signal"><i></i><span>Snapshot tự động</span></div>
      <div class="snapshot-status__content">
        <strong id="latest-snapshot-label">Đang chuẩn bị snapshot…</strong>
        <span id="latest-snapshot-meta"></span>
      </div>
      <div class="snapshot-status__actions">
        <button type="button" id="view-latest-snapshot">Xem bản mới nhất</button>
        <a href="#history">Lịch sử (<span id="snapshot-count">0</span>) ↓</a>
      </div>
    </section>

    <section class="content-section" id="matches">
      <div class="section-heading">
        <div><p class="eyebrow"><span></span> Lịch thi đấu</p><h2 id="matches-heading">Các trận vòng 4</h2></div>
        <div class="match-filters">
          <label class="round-select"><span>Chọn lịch thi đấu</span><select id="round-select" aria-label="Chọn vòng đấu">
            <option value="4">Hiện tại — Vòng 4</option>
            <option value="3">Vòng 3 — 30/11/2026</option>
            <option value="all">Tất cả vòng đấu</option>
          </select></label>
          <div class="filter-group" role="group" aria-label="Lọc trạng thái trận đấu">
          <button class="filter-button is-active" type="button" data-filter="all">Tất cả</button>
          <button class="filter-button" type="button" data-filter="live">Đang diễn ra</button>
          <button class="filter-button" type="button" data-filter="awaiting_confirmation">Chờ xác nhận</button>
          <button class="filter-button" type="button" data-filter="confirmed">Đã xác nhận</button>
          <button class="filter-button" type="button" data-filter="scheduled">Chưa đá</button>
          </div>
        </div>
      </div>
      <div class="match-grid" id="match-grid"></div>
      <p class="empty-state" id="empty-state" hidden>Không có trận đấu ở trạng thái này.</p>
    </section>

    <section class="standings-section" id="standings">
      <div class="standings-copy">
        <p class="eyebrow eyebrow--light"><span></span> Thứ hạng chính thức</p>
        <h2>Bảng xếp hạng</h2>
        <p>Chỉ trận <strong>Đã xác nhận</strong> được cộng điểm. Trận trực tiếp hoặc chờ xác nhận không thay đổi bảng chính thức.</p>
        <button class="button button--primary" id="open-publish" type="button">＋ Công bố BXH</button>
        <div class="legend"><span><i class="legend__dot legend__dot--top"></i> Nhóm dẫn đầu</span><span><i class="legend__dot"></i> Các đội còn lại</span></div>
      </div>
      <div class="standings-main">
        <div class="standings-view-switcher" role="group" aria-label="Chọn bảng xếp hạng theo vòng">
          <button class="is-active" type="button" data-standings-view="current"><span>Sau vòng 4</span><strong>Hiện tại</strong></button>
          <button type="button" data-standings-view="round3"><span>Sau vòng 3</span><strong>30/11/2026</strong></button>
        </div>
        <div class="table-card">
          <div class="table-card__head"><div><span id="standings-view-label">BXH sau vòng 4 · hiện tại</span><strong>Điểm → đối đầu đủ trận → HS → BT → fair-play</strong></div><span class="official-pill" id="standings-view-pill">Live</span></div>
          <div class="table-scroll"><table><thead><tr><th>#</th><th>Đội</th><th>Trận</th><th>T</th><th>H</th><th>B</th><th>BT</th><th>BB</th><th>HS</th><th>Điểm</th></tr></thead><tbody id="standings-body"></tbody></table></div>
        </div>
        <div class="tie-break-panel"><div><span class="tie-break-panel__icon">i</span><strong>Giải thích phân hạng</strong></div><ul id="tie-break-list"></ul></div>
      </div>
    </section>

    <section class="history-section" id="history">
      <div class="section-heading history-heading">
        <div><p class="eyebrow"><span></span> Immutable snapshots</p><h2>Lịch sử công bố</h2></div>
        <label class="history-search"><span aria-hidden="true">⌕</span><input id="snapshot-search" type="search" placeholder="Tìm theo tên hoặc ngày…" /></label>
      </div>
      <div class="history-grid" id="history-grid"></div>
      <div class="history-empty" id="history-empty"><span>▤</span><strong>Chưa có bản công bố</strong><p>Nhấn “Công bố BXH” để đóng băng bảng hiện tại thành một phiên bản bất biến.</p></div>
    </section>

    <footer><span>SoccerPulse demo · Dữ liệu lưu cục bộ</span><span>8 đội · 8 trận · vòng 3–4 · snapshot có phiên bản</span></footer>
  </div>

  <dialog class="edit-dialog" id="edit-dialog">
    <form method="dialog" id="edit-form">
      <div class="dialog-heading"><div><p class="eyebrow"><span></span> Điều chỉnh kết quả</p><h2 id="edit-title">Cập nhật trận đấu</h2></div><button class="dialog-close" type="button" data-close-dialog="edit" aria-label="Đóng">×</button></div>
      <div class="dialog-matchup" id="dialog-matchup"></div>
      <div class="form-grid">
        <label><span>Trạng thái</span><select id="edit-status"><option value="scheduled">Chưa đá</option><option value="live">Đang diễn ra</option><option value="awaiting_confirmation">Chờ xác nhận</option><option value="confirmed">Đã xác nhận</option></select></label>
        <label id="minute-field"><span>Phút thi đấu</span><input id="edit-minute" type="number" min="1" max="120" inputmode="numeric" /></label>
      </div>
      <fieldset class="score-editor"><legend>Tỷ số</legend><label><span id="home-score-label">Đội nhà</span><input id="edit-home-score" type="number" min="0" max="99" inputmode="numeric" required /></label><span class="score-divider">—</span><label><span id="away-score-label">Đội khách</span><input id="edit-away-score" type="number" min="0" max="99" inputmode="numeric" required /></label></fieldset>
      <div class="form-grid audit-fields"><label><span>Người cập nhật</span><input id="edit-actor" type="text" maxlength="80" value="Ban tổ chức" required /></label><label><span>Lý do thay đổi</span><input id="edit-reason" type="text" maxlength="160" placeholder="Ví dụ: Trọng tài điều chỉnh bàn thắng" required /></label></div>
      <p class="form-note">Mỗi lần lưu tạo một revision mới; dữ liệu cũ không bị xóa.</p>
      <section class="audit-log"><h3>Lịch sử thay đổi</h3><div id="audit-history"></div></section>
      <div class="dialog-actions"><button class="button button--cancel" type="button" data-close-dialog="edit">Hủy</button><button class="button button--primary" id="save-revision-button" type="submit">Lưu revision</button></div>
    </form>
  </dialog>

  <dialog class="edit-dialog publish-dialog" id="publish-dialog">
    <form method="dialog" id="publish-form">
      <div class="dialog-heading"><div><p class="eyebrow"><span></span> Đóng băng dữ liệu</p><h2>Công bố bảng xếp hạng</h2></div><button class="dialog-close" type="button" data-close-dialog="publish" aria-label="Đóng">×</button></div>
      <div class="snapshot-preview" id="snapshot-preview"></div>
      <div class="publish-fields"><label><span>Tên bản công bố</span><input id="publish-label" type="text" maxlength="80" value="Vòng 4 — Bảng chính thức" required /></label><label><span>Ghi chú</span><textarea id="publish-note" rows="3" maxlength="300" placeholder="Ghi chú các kết quả chờ xác nhận…"></textarea></label></div>
      <p class="form-note">Snapshot lưu nguyên bảng, luật xếp hạng và revision đầu vào. Thay đổi sau này không ghi đè snapshot này.</p>
      <div class="dialog-actions"><button class="button button--cancel" type="button" data-close-dialog="publish">Hủy</button><button class="button button--primary" type="submit">Công bố phiên bản</button></div>
    </form>
  </dialog>

  <dialog class="edit-dialog snapshot-dialog" id="snapshot-dialog">
    <div class="snapshot-detail">
      <div class="dialog-heading"><div><p class="eyebrow"><span></span> Phiên bản đã công bố</p><h2 id="snapshot-title"></h2></div><button class="dialog-close" type="button" data-close-dialog="snapshot" aria-label="Đóng">×</button></div>
      <div id="snapshot-content"></div>
      <div class="dialog-actions"><button class="button button--cancel" type="button" data-close-dialog="snapshot">Đóng</button><button class="button button--restore" id="restore-open-snapshot" type="button">↶ Khôi phục thời điểm này</button><button class="button button--primary" id="download-open-snapshot" type="button">↓ Tải PNG</button></div>
    </div>
  </dialog>

  <div class="toast" id="toast" role="status" aria-live="polite">Đã cập nhật</div>
`;

const matchGrid = root.querySelector('#match-grid');
const standingsBody = root.querySelector('#standings-body');
const emptyState = root.querySelector('#empty-state');
const editDialog = root.querySelector('#edit-dialog');
const publishDialog = root.querySelector('#publish-dialog');
const snapshotDialog = root.querySelector('#snapshot-dialog');
const editForm = root.querySelector('#edit-form');
const publishForm = root.querySelector('#publish-form');
const statusSelect = root.querySelector('#edit-status');
const minuteField = root.querySelector('#minute-field');
const scoreInputs = [root.querySelector('#edit-home-score'), root.querySelector('#edit-away-score')];

render();

root.addEventListener('click', (event) => {
  const standingsViewButton = event.target.closest('[data-standings-view]');
  if (standingsViewButton) {
    activeStandingsView = standingsViewButton.dataset.standingsView;
    root.querySelectorAll('[data-standings-view]').forEach((button) => button.classList.toggle('is-active', button === standingsViewButton));
    renderStandings();
    return;
  }
  const filterButton = event.target.closest('[data-filter]');
  if (filterButton) {
    activeFilter = filterButton.dataset.filter;
    root.querySelectorAll('[data-filter]').forEach((button) => button.classList.toggle('is-active', button === filterButton));
    renderMatches();
    return;
  }
  const editButton = event.target.closest('[data-edit-match]');
  if (editButton) { openEditor(editButton.dataset.editMatch); return; }
  const confirmButton = event.target.closest('[data-confirm-match]');
  if (confirmButton) { openEditor(confirmButton.dataset.confirmMatch, { confirmMode: true }); return; }
  const closeButton = event.target.closest('[data-close-dialog]');
  if (closeButton) { ({ edit: editDialog, publish: publishDialog, snapshot: snapshotDialog })[closeButton.dataset.closeDialog]?.close(); return; }
  if (event.target.closest('#open-publish')) { openPublishDialog(); return; }
  if (event.target.closest('#view-latest-snapshot')) { openSnapshot(snapshots[0]?.id); return; }
  const viewButton = event.target.closest('[data-view-snapshot]');
  if (viewButton) { openSnapshot(viewButton.dataset.viewSnapshot); return; }
  const downloadButton = event.target.closest('[data-download-snapshot]');
  if (downloadButton) { downloadSnapshotImage(snapshotById(downloadButton.dataset.downloadSnapshot)); return; }
  const restoreButton = event.target.closest('[data-restore-snapshot]');
  if (restoreButton) { restoreSnapshot(restoreButton.dataset.restoreSnapshot); return; }
  if (event.target.closest('#download-open-snapshot')) { downloadSnapshotImage(snapshotById(selectedSnapshotId)); return; }
  if (event.target.closest('#restore-open-snapshot')) { restoreSnapshot(selectedSnapshotId); return; }
  if (event.target.closest('#reset-demo')) {
    matches = structuredClone(DEMO_MATCHES); snapshots = [];
    persistMatches();
    ensureSeedSnapshots();
    activeFilter = 'all'; activeRound = 4;
    root.querySelector('#round-select').value = '4';
    root.querySelectorAll('[data-filter]').forEach((button) => button.classList.toggle('is-active', button.dataset.filter === 'all'));
    render(); showToast('Đã khôi phục dữ liệu và xóa snapshot demo');
  }
});

statusSelect.addEventListener('change', updateEditorState);
root.querySelector('#round-select').addEventListener('change', (event) => {
  activeRound = event.target.value === 'all' ? 'all' : Number(event.target.value);
  activeFilter = 'all';
  root.querySelectorAll('[data-filter]').forEach((button) => button.classList.toggle('is-active', button.dataset.filter === 'all'));
  renderMatches();
});
root.querySelector('#snapshot-search').addEventListener('input', renderHistory);

editForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const match = matches.find((item) => item.id === editingMatchId);
  if (!match) return;
  const status = statusSelect.value;
  const homeScore = status === 'scheduled' ? 0 : Number.parseInt(scoreInputs[0].value, 10);
  const awayScore = status === 'scheduled' ? 0 : Number.parseInt(scoreInputs[1].value, 10);
  const actor = root.querySelector('#edit-actor').value.trim();
  const reason = root.querySelector('#edit-reason').value.trim();
  if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore) || homeScore < 0 || awayScore < 0 || !actor || !reason) return;
  const before = { homeScore: match.homeScore, awayScore: match.awayScore, status: match.status };
  const after = { homeScore, awayScore, status };
  const revision = recordMatchRevision(
    match,
    {
      ...after,
      liveMinute: status === 'live' ? clamp(Number.parseInt(root.querySelector('#edit-minute').value, 10) || 1, 1, 120) : null,
    },
    { actor, reason },
  );
  if (!revision) { editDialog.close(); showToast('Không có thay đổi để lưu'); return; }
  persistMatches();
  const automaticSnapshot = createAutomaticSnapshot(
    `Tự động — ${match.id.toUpperCase()} — revision ${match.history.length}`,
    `${actor}: ${formatChange(before, after)}. Lý do: ${reason}`,
    {
      type: 'match_revision',
      matchId: match.id,
      revisionId: revision.id,
      actor,
      reason,
      before,
      after,
    },
  );
  render(); editDialog.close(); showToast(`Đã lưu revision và snapshot ${automaticSnapshot.id}`);
});

publishForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const label = root.querySelector('#publish-label').value.trim();
  const note = root.querySelector('#publish-note').value.trim();
  if (!label) return;
  const snapshot = createStandingsSnapshot({
    label,
    note,
    teams: TEAMS,
    matches,
    publication: publicationMetadata({ type: 'manual_publish', actor: 'Ban tổ chức' }),
  });
  snapshots.unshift(snapshot); persistSnapshots(); renderHistory(); publishDialog.close(); showToast(`Đã công bố ${snapshot.id}`);
});

[editDialog, publishDialog, snapshotDialog].forEach((modal) => modal.addEventListener('click', (event) => { if (event.target === modal) modal.close(); }));

function render() { renderSummary(); renderSnapshotStatus(); renderMatches(); renderStandings(); renderHistory(); }

function renderSummary() {
  Object.keys(STATUS).forEach((status) => { root.querySelector(`#${status}-count`).textContent = matches.filter((match) => match.status === status).length; });
}

function renderSnapshotStatus() {
  const latest = snapshots[0];
  root.querySelector('#snapshot-count').textContent = snapshots.length;
  root.querySelector('#latest-snapshot-label').textContent = latest?.label || 'Chưa có snapshot';
  root.querySelector('#latest-snapshot-meta').textContent = latest
    ? `${formatDate(latest.publishedAt)} · ${latest.checksum}`
    : 'Snapshot sẽ được tạo sau lần cập nhật tiếp theo.';
  root.querySelector('#view-latest-snapshot').disabled = !latest;
}

function renderMatches() {
  const roundMatches = activeRound === 'all' ? matches : matches.filter((match) => match.round === activeRound);
  const visibleMatches = activeFilter === 'all' ? roundMatches : roundMatches.filter((match) => match.status === activeFilter);
  root.querySelector('#matches-heading').textContent = activeRound === 'all' ? 'Tất cả trận đấu' : `Các trận vòng ${activeRound}`;
  emptyState.hidden = visibleMatches.length > 0;
  matchGrid.innerHTML = visibleMatches.map((match) => {
    const home = teamById(match.homeTeamId); const away = teamById(match.awayTeamId);
    const isScheduled = match.status === 'scheduled';
    const visualImage = isScheduled ? '' : `<img src="${match.image}" alt="Ảnh bảng điểm minh họa cho ${home.shortName} và ${away.shortName}" />`;
    const score = isScheduled ? '<span class="versus">VS</span>' : `<span>${match.homeScore}</span><i>:</i><span>${match.awayScore}</span>`;
    const statusSuffix = match.status === 'live' ? ` · ${match.liveMinute}'` : '';
    return `<article class="match-card match-card--${match.status}">
      <div class="match-card__visual">${visualImage}<span class="status-badge status-badge--${match.status}"><i></i>${STATUS[match.status].label}${statusSuffix}</span><span class="round-badge">Vòng ${match.round}</span><div class="visual-score">${score}</div></div>
      <div class="match-card__body"><div class="match-team">${teamBadge(home)}<strong>${home.shortName}</strong><span>${home.code}</span></div><div class="match-meta"><span>${match.kickoff}</span><strong>${isScheduled ? 'VS' : `${match.homeScore} — ${match.awayScore}`}</strong><span>${match.venue}</span></div><div class="match-team match-team--away">${teamBadge(away)}<strong>${away.shortName}</strong><span>${away.code}</span></div></div>
      <div class="match-card__actions">
        ${match.status === 'awaiting_confirmation' ? `<button class="confirm-match-button" type="button" data-confirm-match="${match.id}"><span aria-hidden="true">✓</span> BTC xác nhận kết quả</button>` : ''}
        <button class="edit-match-button" type="button" data-edit-match="${match.id}"><span aria-hidden="true">✎</span> Điều chỉnh · ${match.history?.length || 0} revision</button>
      </div>
    </article>`;
  }).join('');
}

function renderStandings() {
  const roundThreeSnapshot = snapshots.find((snapshot) => snapshot.id === 'PUB-20261130150000000');
  const currentCalculation = calculateStandingsDetails(TEAMS, matches);
  const isHistorical = activeStandingsView === 'round3' && roundThreeSnapshot;
  const rows = isHistorical ? roundThreeSnapshot.rows : currentCalculation.rows;
  const tieBreakDecisions = isHistorical ? roundThreeSnapshot.tieBreakDecisions : currentCalculation.tieBreakDecisions;
  root.querySelector('#standings-view-label').textContent = isHistorical
    ? `BXH sau vòng 3 · ${formatDate(roundThreeSnapshot.publishedAt)}`
    : 'BXH sau vòng 4 · cập nhật hiện tại';
  root.querySelector('#standings-view-pill').textContent = isHistorical ? 'Snapshot' : 'Live';
  standingsBody.innerHTML = rows.map((row) => {
    const team = teamById(row.teamId); const goalDifference = row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference;
    return `<tr class="${row.position <= 3 ? 'is-top-three' : ''}"><td><span class="position${row.rankingPending ? ' position--pending' : ''}" title="${row.rankingPending ? 'Chờ quyết định phân hạng cuối cùng' : ''}">${row.position}${row.rankingPending ? '*' : ''}</span></td><th scope="row"><span class="table-team">${teamBadge(team, true)}<span><strong>${team.name}</strong><small>${team.code}</small></span></span></th><td>${row.played}</td><td>${row.won}</td><td>${row.drawn}</td><td>${row.lost}</td><td>${row.goalsFor}</td><td>${row.goalsAgainst}</td><td>${goalDifference}</td><td><strong class="points">${row.points}</strong></td></tr>`;
  }).join('');
  root.querySelector('#tie-break-list').innerHTML = tieBreakDecisions.length ? tieBreakDecisions.map((decision) => {
    const names = decision.teamIds.map((id) => teamById(id).shortName).join(', ');
    return `<li><strong>${decision.points} điểm — ${names}:</strong> ${decision.headToHeadApplied ? 'đã áp dụng mini-table đối đầu vì đủ các trận.' : `bỏ qua đối đầu vì còn thiếu ${decision.missingMutualMatches.join(', ')}; dùng HS, BT và fair-play.`}</li>`;
  }).join('') : '<li>Không có nhóm đồng điểm cần phân hạng.</li>';
}

function renderHistory() {
  const query = root.querySelector('#snapshot-search').value.trim().toLocaleLowerCase('vi');
  const filtered = snapshots.filter((snapshot) => `${snapshot.label} ${snapshot.publishedAt}`.toLocaleLowerCase('vi').includes(query));
  root.querySelector('#history-empty').hidden = filtered.length > 0;
  root.querySelector('#history-grid').innerHTML = filtered.map((snapshot) => `<article class="history-card"><div class="history-card__top"><span class="snapshot-version">#${snapshot.publication?.sequence || '—'} · v${snapshot.version}</span><time>${formatDate(snapshot.publishedAt)}</time></div><h3>${escapeHtml(snapshot.label)}</h3><p>${escapeHtml(snapshot.note || `${snapshot.excludedMatches.length} trận chưa được tính vào bảng.`)}</p><div class="history-event"><strong>${publicationEventLabel(snapshot.publication?.event)}</strong><span>${snapshot.publication?.event?.revisionId || snapshot.publication?.event?.sourceSnapshotId || 'Snapshot hệ thống'}</span></div><dl><div><dt>ID</dt><dd>${snapshot.id}</dd></div><div><dt>Phiên bản trước</dt><dd>${snapshot.publication?.previousSnapshotId || 'Bắt đầu chuỗi'}</dd></div><div><dt>Checksum</dt><dd>${snapshot.checksum}</dd></div><div><dt>Đầu vào</dt><dd>${snapshot.includedMatchIds.length} trận xác nhận</dd></div></dl><div class="history-card__actions"><button type="button" data-view-snapshot="${snapshot.id}">Xem & so sánh</button><button type="button" data-restore-snapshot="${snapshot.id}">↶ Khôi phục</button><button type="button" data-download-snapshot="${snapshot.id}">↓ PNG</button></div></article>`).join('');
}

function openEditor(matchId, { confirmMode = false } = {}) {
  const match = matches.find((item) => item.id === matchId); if (!match) return;
  editingMatchId = matchId;
  const home = teamById(match.homeTeamId); const away = teamById(match.awayTeamId);
  root.querySelector('#edit-title').textContent = `${home.shortName} vs ${away.shortName}`;
  root.querySelector('#dialog-matchup').innerHTML = `<span>${teamBadge(home)}<strong>${home.name}</strong></span><b>VS</b><span>${teamBadge(away)}<strong>${away.name}</strong></span>`;
  root.querySelector('#home-score-label').textContent = home.shortName; root.querySelector('#away-score-label').textContent = away.shortName;
  statusSelect.value = confirmMode ? 'confirmed' : match.status;
  scoreInputs[0].value = match.homeScore; scoreInputs[1].value = match.awayScore;
  root.querySelector('#edit-minute').value = match.liveMinute || 1;
  root.querySelector('#edit-actor').value = 'Ban tổ chức';
  root.querySelector('#edit-reason').value = confirmMode ? 'BTC xác nhận kết quả theo biên bản trọng tài' : '';
  root.querySelector('#save-revision-button').textContent = confirmMode ? 'Xác nhận & lưu revision' : 'Lưu revision';
  root.querySelector('#audit-history').innerHTML = match.history?.length ? [...match.history].reverse().map((revision) => `<article><span>${formatDate(revision.changedAt)}</span><strong>${escapeHtml(revision.actor)}</strong><p>${formatChange(revision.from, revision.to)} · ${escapeHtml(revision.reason)}</p></article>`).join('') : '<p class="audit-empty">Chưa có thay đổi nào được ghi nhận.</p>';
  updateEditorState(); editDialog.showModal();
}

function openPublishDialog() {
  const calculation = calculateStandingsDetails(TEAMS, matches); const excluded = matches.filter((match) => match.status !== 'confirmed');
  root.querySelector('#snapshot-preview').innerHTML = `<strong>${calculation.rows.length} đội · ${calculation.includedMatchIds.length} trận được tính</strong><span>${excluded.length} trận bị loại: ${excluded.map((match) => `${match.id} (${STATUS[match.status].label})`).join(', ') || 'không có'}</span>`;
  root.querySelector('#publish-label').value = `Vòng 4 — ${formatDate(new Date().toISOString())}`;
  root.querySelector('#publish-note').value = excluded.length ? `Không tính ${excluded.map((match) => `${match.id} ${STATUS[match.status].label.toLowerCase()}`).join(', ')}.` : 'Tất cả kết quả đã được xác nhận.';
  publishDialog.showModal();
}

function openSnapshot(snapshotId) {
  const snapshot = snapshotById(snapshotId); if (!snapshot) return;
  selectedSnapshotId = snapshotId;
  const comparison = compareStandings(calculateStandingsDetails(TEAMS, matches).rows, snapshot.rows);
  root.querySelector('#snapshot-title').textContent = snapshot.label;
  root.querySelector('#snapshot-content').innerHTML = `<div class="snapshot-meta"><span>${formatDate(snapshot.publishedAt)}</span><span>${snapshot.ruleset}</span><span>${snapshot.checksum}</span><span>Trước: ${snapshot.publication?.previousSnapshotId || 'Bắt đầu chuỗi'}</span></div><p class="snapshot-note">${escapeHtml(snapshot.note || 'Không có ghi chú.')}</p><div class="comparison-table"><div class="comparison-row comparison-row--head"><span>Đội</span><span>Lúc công bố</span><span>Hiện tại</span><span>Thay đổi</span></div>${comparison.map((item) => {
    const team = teamById(item.teamId); const movement = item.positionChange > 0 ? `↑ ${item.positionChange}` : item.positionChange < 0 ? `↓ ${Math.abs(item.positionChange)}` : '—';
    return `<div class="comparison-row"><span>${teamBadge(team, true)}<strong>${team.shortName}</strong></span><span>#${item.publishedPosition} · ${item.publishedPoints}đ</span><span>#${item.currentPosition} · ${item.currentPoints}đ</span><span class="movement movement--${item.positionChange > 0 ? 'up' : item.positionChange < 0 ? 'down' : 'same'}">${movement}</span></div>`;
  }).join('')}</div><details class="snapshot-input"><summary>Dữ liệu đầu vào đã đóng băng</summary><pre>${escapeHtml(JSON.stringify(snapshot.frozenInput, null, 2))}</pre></details>`;
  snapshotDialog.showModal();
}

function updateEditorState() {
  const isScheduled = statusSelect.value === 'scheduled';
  scoreInputs.forEach((input) => { input.disabled = isScheduled; });
  minuteField.hidden = statusSelect.value !== 'live';
}

function downloadSnapshotImage(snapshot) {
  if (!snapshot) return;
  const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 900;
  const context = canvas.getContext('2d');
  context.fillStyle = '#0d2a21'; context.fillRect(0, 0, 1200, 900);
  context.fillStyle = '#c8ff61'; context.font = '700 22px "Be Vietnam Pro", sans-serif'; context.fillText('SOCCERPULSE · OFFICIAL STANDINGS', 70, 72);
  context.fillStyle = '#ffffff'; context.font = '800 46px "Be Vietnam Pro", sans-serif'; context.fillText(snapshot.label, 70, 132);
  context.fillStyle = '#a9beb6'; context.font = '400 18px "Be Vietnam Pro", sans-serif'; context.fillText(`${formatDate(snapshot.publishedAt)} · ${snapshot.ruleset}`, 70, 172);
  context.fillStyle = '#ffffff'; context.fillRect(55, 215, 1090, 570); context.fillStyle = '#e9f7d2'; context.fillRect(55, 215, 1090, 54);
  const columns = [80, 155, 640, 735, 815, 895, 985];
  ['#', 'ĐỘI', 'TRẬN', 'BT', 'BB', 'HS', 'ĐIỂM'].forEach((label, index) => { context.fillStyle = '#496158'; context.font = '700 15px "Be Vietnam Pro", sans-serif'; context.fillText(label, columns[index], 248); });
  snapshot.rows.forEach((row, index) => {
    const team = teamById(row.teamId); const y = 315 + index * 57;
    if (index % 2 === 1) { context.fillStyle = '#f5f7f3'; context.fillRect(55, y - 34, 1090, 56); }
    context.fillStyle = '#183329'; context.font = '700 18px "Be Vietnam Pro", sans-serif'; context.fillText(String(row.position), columns[0], y); context.fillText(team.name, columns[1], y);
    context.font = '600 17px "Be Vietnam Pro", sans-serif';
    [row.played, row.goalsFor, row.goalsAgainst, row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference, row.points].forEach((value, valueIndex) => context.fillText(String(value), columns[valueIndex + 2], y));
  });
  context.fillStyle = '#a9beb6'; context.font = '400 15px "Be Vietnam Pro", sans-serif'; context.fillText(`Checksum: ${snapshot.checksum}`, 70, 840);
  const link = document.createElement('a'); link.download = `${snapshot.id}-${slugify(snapshot.label)}.png`; link.href = canvas.toDataURL('image/png'); link.click();
  showToast('Đã tạo PNG từ snapshot, không dùng dữ liệu live');
}

function formatChange(from, to) {
  if (!from) return `Khởi tạo ${to.homeScore}–${to.awayScore} · ${STATUS[to.status]?.label || to.status}`;
  return `${from.homeScore}–${from.awayScore} (${STATUS[from.status]?.label || from.status}) → ${to.homeScore}–${to.awayScore} (${STATUS[to.status]?.label || to.status})`;
}

function teamBadge(team, compact = false) { return `<span class="team-badge${compact ? ' team-badge--compact' : ''}" style="--team-color:${team.color}" aria-hidden="true">${team.code.slice(0, 2)}</span>`; }
function teamById(teamId) { return TEAMS.find((team) => team.id === teamId); }
function snapshotById(snapshotId) { return snapshots.find((snapshot) => snapshot.id === snapshotId); }
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

function createAutomaticSnapshot(label, note, event = { type: 'automatic' }) {
  const snapshot = createStandingsSnapshot({
    label,
    note,
    teams: TEAMS,
    matches,
    publication: publicationMetadata(event),
  });
  snapshots.unshift(snapshot);
  persistSnapshots();
  return snapshot;
}

function publicationMetadata(event) {
  return {
    sequence: snapshots.reduce((highest, snapshot) => Math.max(highest, snapshot.publication?.sequence || 0), 0) + 1,
    previousSnapshotId: snapshots[0]?.id || null,
    event,
  };
}

function publicationEventLabel(event) {
  if (!event) return 'Snapshot phiên bản cũ';
  return ({
    match_revision: `Cập nhật ${event.matchId}`,
    restore: 'Khôi phục lịch sử',
    manual_publish: 'BTC công bố thủ công',
    round_closed: 'Chốt vòng đấu',
    current_seed: 'Khởi tạo bảng hiện tại',
    automatic: 'Snapshot tự động',
  })[event.type] || 'Cập nhật hệ thống';
}

function restoreSnapshot(snapshotId) {
  const snapshot = snapshotById(snapshotId);
  if (!snapshot) return;
  const accepted = window.confirm(`Khôi phục bảng hiện tại về “${snapshot.label}”? Thao tác này sẽ tạo revision và snapshot mới, không xóa lịch sử cũ.`);
  if (!accepted) return;
  const audit = {
    actor: 'Ban tổ chức',
    reason: `Khôi phục theo snapshot ${snapshot.id}`,
  };
  const revisions = restoreMatchesToFrozenInput(matches, snapshot.frozenInput, audit);
  if (revisions.length === 0) {
    snapshotDialog.close();
    showToast('Bảng hiện tại đã giống snapshot này');
    return;
  }
  persistMatches();
  const restoredSnapshot = createAutomaticSnapshot(
    `Khôi phục — ${snapshot.label}`,
    `Khôi phục ${revisions.length} trận theo ${snapshot.id}; lịch sử cũ được giữ nguyên.`,
    {
      type: 'restore',
      sourceSnapshotId: snapshot.id,
      revisionIds: revisions.map((revision) => revision.id),
      changedMatchIds: revisions.map((revision) => revision.id.split('-').slice(1, -1).join('-')),
      actor: audit.actor,
    },
  );
  activeStandingsView = 'current';
  root.querySelectorAll('[data-standings-view]').forEach((button) => button.classList.toggle('is-active', button.dataset.standingsView === 'current'));
  render();
  snapshotDialog.close();
  showToast(`Đã khôi phục và lưu snapshot ${restoredSnapshot.id}`);
}

function ensureSeedSnapshots() {
  const hadSnapshots = snapshots.length > 0;
  if (!snapshots.some((snapshot) => snapshot.id === 'PUB-20261130150000000')) {
    snapshots.push(createStandingsSnapshot({
      label: 'Vòng 3 — Bảng sau vòng đấu',
      note: 'Bảng được công bố sau khi bốn trận vòng 3 đều đã xác nhận.',
      teams: TEAMS,
      matches: matches.filter((match) => match.round === 3),
      publishedAt: new Date('2026-11-30T15:00:00.000Z'),
      publication: {
        sequence: 1,
        previousSnapshotId: null,
        event: { type: 'round_closed', round: 3 },
      },
    }));
  }
  if (!hadSnapshots) {
    const roundThreeSnapshot = snapshots.find((snapshot) => snapshot.id === 'PUB-20261130150000000');
    snapshots.push(createStandingsSnapshot({
      label: 'Khởi tạo — Vòng 4',
      note: 'Snapshot tự động đầu tiên của bảng hiện tại trước khi hoàn tất vòng 4.',
      teams: TEAMS,
      matches,
      publishedAt: new Date('2026-12-03T02:00:00.000Z'),
      publication: {
        sequence: 2,
        previousSnapshotId: roundThreeSnapshot?.id || null,
        event: { type: 'current_seed', round: 4 },
      },
    }));
  }
  snapshots.sort((first, second) => new Date(second.publishedAt) - new Date(first.publishedAt));
  persistSnapshots();
}
function persistMatches() { try { localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify(matches)); } catch { /* In-memory fallback. */ } }
function persistSnapshots() { try { localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshots)); } catch { /* In-memory fallback. */ } }

function loadMatches() {
  try {
    const saved = JSON.parse(localStorage.getItem(MATCH_STORAGE_KEY));
    if (Array.isArray(saved) && saved.length === DEMO_MATCHES.length) return saved.map(normalizeSavedMatch);
    const legacy = JSON.parse(localStorage.getItem('soccer-pulse-demo-v1'));
    if (Array.isArray(legacy) && legacy.length === DEMO_MATCHES.length) return legacy.map(normalizeSavedMatch);
  } catch { /* Use bundled data. */ }
  return structuredClone(DEMO_MATCHES);
}

function normalizeSavedMatch(match) { return { ...match, status: match.status === 'finished' ? 'confirmed' : match.status, history: match.history || [] }; }
function loadSnapshots() { try { const saved = JSON.parse(localStorage.getItem(SNAPSHOT_STORAGE_KEY)); if (Array.isArray(saved)) return saved; } catch { /* Empty history. */ } return []; }
function formatDate(value) { return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value)); }
function escapeHtml(value) { return String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]); }
function slugify(value) { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''); }
function showToast(message) { const toast = root.querySelector('#toast'); toast.textContent = message; toast.classList.add('is-visible'); window.clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2800); }
