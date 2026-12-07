const STORAGE_KEY = 'haru-growth-v1';
const DAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];
const MONTHS_KO = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];
const DEFAULT_ACTIVITIES = [
  { id: 'diary', name: '일기', icon: '✎', description: '삼성노트에 쓴 날만 체크해요' },
  { id: 'reading', name: '독서', icon: '📚', description: '몇 쪽 읽었든 충분해요' },
  { id: 'gym', name: '헬스', icon: '🏋️', description: '몸을 움직인 날을 남겨요' },
  { id: 'boxing', name: '복싱', icon: '🥊', description: '훈련한 날을 체크해요' },
  { id: 'palro', name: '팔로 영어학원', icon: '🗣️', description: '수업이나 복습을 기록해요' },
  { id: 'stocks', name: '주식 공부', icon: '📈', description: '시장과 기업을 공부해요' },
];

const dateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const parseDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const todayKey = dateKey(new Date());
const defaultState = () => ({ activities: DEFAULT_ACTIVITIES.map((item) => ({ ...item })), archivedActivities: [], records: {}, notes: {}, deadlines: [], createdAt: new Date().toISOString() });
let state = loadState();
let viewMonth = new Date();
let selectedCalendarDate = todayKey;
let toastTimer;
let pendingDeleteActivityId = null;
let activityDrag = null;
let selectedHistoryActivityId = 'diary';
let selectedNoteActivityId = 'all';

function normalizeState(saved) {
  if (!saved || typeof saved !== 'object') return defaultState();
  const activities = Array.isArray(saved.activities) ? [...saved.activities] : DEFAULT_ACTIVITIES.map((item) => ({ ...item }));
  const archivedActivities = Array.isArray(saved.archivedActivities) ? [...saved.archivedActivities] : [];
  DEFAULT_ACTIVITIES.forEach((activity) => {
    if (!activities.some((item) => item.id === activity.id) && !archivedActivities.some((item) => item.id === activity.id)) activities.push({ ...activity });
  });
  let records = saved.records && typeof saved.records === 'object' ? saved.records : {};
  // Migrate the first version, which stored one diary check per date.
  if (!saved.records && saved.entries && typeof saved.entries === 'object') {
    records = Object.fromEntries(Object.entries(saved.entries).filter(([, done]) => done === true).map(([date]) => [date, { diary: true }]));
  }
  return { activities, archivedActivities, records, notes: saved.notes && typeof saved.notes === 'object' ? saved.notes : {}, deadlines: Array.isArray(saved.deadlines) ? saved.deadlines : [], createdAt: saved.createdAt || new Date().toISOString() };
}

function loadState() {
  try { return normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY))); }
  catch (error) { console.warn('저장된 기록을 읽지 못했습니다.', error); return defaultState(); }
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch (error) { showToast('저장 공간을 확인해 주세요.'); }
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function completedIds(key) { return Object.keys(state.records[key] || {}).filter((id) => state.records[key][id] === true); }
function dayCount(key) { return completedIds(key).length; }
function activeDays() { return Object.keys(state.records).filter((key) => dayCount(key) > 0).sort(); }
function activityTotal() { return activeDays().reduce((sum, key) => sum + dayCount(key), 0); }
function monthDays(year, month) { return activeDays().filter((key) => { const date = parseDate(key); return date.getFullYear() === year && date.getMonth() === month; }); }
function monthActivityTotal(year, month) { return monthDays(year, month).reduce((sum, key) => sum + dayCount(key), 0); }
function activityCount(activityId, keys) { return keys.reduce((sum, key) => sum + (state.records[key]?.[activityId] ? 1 : 0), 0); }
function renderMonthActivityBars(year, month) {
  const keys = monthDays(year, month);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const now = new Date();
  const daysSoFar = year === now.getFullYear() && month === now.getMonth() ? now.getDate() : daysInMonth;
  if (!state.activities.length) return '<div class="empty-state">활동을 추가하면 여기에 기록이 쌓여요.</div>';
  return `<div class="activity-bars">${state.activities.map((activity) => {
    const count = activityCount(activity.id, keys);
    const percent = Math.min(100, Math.round(count / daysSoFar * 100));
    return `<div class="activity-bar-row"><span class="activity-bar-icon">${escapeHTML(activity.icon || '✦')}</span><span class="activity-bar-name">${escapeHTML(activity.name)}</span><div class="activity-bar-track"><i style="width:${percent}%"></i></div><strong>${percent}%<small>${count}/${daysSoFar}일</small></strong></div>`;
  }).join('')}</div>`;
}
function streakCount() {
  const keys = new Set(activeDays());
  let cursor = parseDate(todayKey);
  if (!keys.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (keys.has(dateKey(cursor))) { streak += 1; cursor.setDate(cursor.getDate() - 1); }
  return streak;
}
function monthRate(year, month) {
  const days = new Date(year, month + 1, 0).getDate();
  const possibleChecks = Math.max(1, state.activities.length * days);
  return Math.round(monthActivityTotal(year, month) / possibleChecks * 100);
}
function formatToday() { return new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date()); }
function countdownCard(label, endDate, elapsedDays, totalDays) {
  const now = new Date();
  const todayOrdinal = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const endOrdinal = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  const remaining = Math.max(0, Math.round((endOrdinal - todayOrdinal) / 86400000));
  const percent = Math.min(100, Math.round(elapsedDays / totalDays * 100));
  const remainingPercent = Math.max(0, 100 - percent);
  const deadline = `${endDate.getMonth() + 1}월 ${endDate.getDate()}일`;
  return `<article class="countdown-card"><div class="countdown-top"><span>${label} 마감</span><span class="countdown-date">${deadline}</span></div><div class="countdown-value">${remaining === 0 ? '오늘' : remaining}<small>${remaining === 0 ? '' : '일 남음'}</small></div><p class="countdown-copy"><strong>${remainingPercent}% 남음</strong> · 남은 시간에 오늘의 성장을 더해요.</p><div class="countdown-track"><i style="width:${percent}%"></i></div><div class="countdown-meta"><span>기간 경과 ${percent}%</span><strong>${elapsedDays} / ${totalDays}일</strong></div></article>`;
}
function renderCountdowns(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthLength = new Date(year, month + 1, 0).getDate();
  const yearLength = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
  const yearDay = Math.floor((Date.UTC(year, month, now.getDate()) - Date.UTC(year, 0, 1)) / 86400000) + 1;
  return `<section class="deadline-section"><div class="section-heading"><div><h2>나에게 남은 시간</h2><p>오늘 이후, 마감일까지 남은 날짜</p></div><span class="deadline-mark">⌛</span></div><div class="countdown-grid">${countdownCard('이번 달', new Date(year, month + 1, 0), now.getDate(), monthLength)}${countdownCard('올해', new Date(year, 11, 31), yearDay, yearLength)}</div></section>`;
}
function deadlineOffset(deadline) {
  const target = parseDate(deadline.date);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const due = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
  return Math.round((due - today) / 86400000);
}
function renderPersonalDeadlines() {
  const deadlines = [...state.deadlines].sort((a, b) => {
    const aOffset = deadlineOffset(a); const bOffset = deadlineOffset(b);
    if (aOffset >= 0 && bOffset < 0) return -1;
    if (aOffset < 0 && bOffset >= 0) return 1;
    return aOffset >= 0 ? aOffset - bOffset : bOffset - aOffset;
  });
  const cards = deadlines.map((deadline) => {
    const offset = deadlineOffset(deadline);
    const badge = offset === 0 ? 'D-day' : offset > 0 ? `D-${offset}` : `D+${Math.abs(offset)}`;
    const date = parseDate(deadline.date);
    const dateLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }).format(date);
    return `<article class="personal-deadline-card ${offset < 0 ? 'past' : ''}"><div class="personal-deadline-date">${dateLabel}</div><div class="personal-deadline-name">${escapeHTML(deadline.name)}</div><strong class="personal-deadline-count">${badge}</strong><button class="personal-deadline-remove" data-action="remove-deadline" data-id="${escapeHTML(deadline.id)}" aria-label="${escapeHTML(deadline.name)} D-day 삭제">×</button></article>`;
  }).join('');
  return `<section class="personal-deadlines"><div class="section-heading"><div><h2>내 목표 D-day</h2><p>시험과 목표 날짜를 모아봐요</p></div><button class="add-activity-inline" data-action="open-deadline">+ D-day 추가</button></div>${cards || '<div class="empty-state">기억해 둘 날짜가 있나요? 시험이나 새 목표를 추가해 보세요.</div>'}</section>`;
}

function render() {
  const route = location.hash.replace('#', '') || 'today';
  document.querySelectorAll('[data-tab]').forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === route));
  const root = document.getElementById('app-content');
  if (route === 'calendar') root.innerHTML = renderCalendar();
  else if (route === 'growth') root.innerHTML = renderGrowth();
  else if (route === 'notes') root.innerHTML = renderNotes();
  else root.innerHTML = renderToday();
}

function renderToday() {
  const todayDone = dayCount(todayKey);
  const currentMonth = new Date().getMonth();
  const currentYear = new Date().getFullYear();
  const monthActiveDays = monthDays(currentYear, currentMonth).length;
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const week = Array.from({ length: 7 }, (_, i) => { const date = new Date(weekStart); date.setDate(date.getDate() + i); return date; });
  const activityCards = state.activities.map((activity) => {
    const done = Boolean(state.records[todayKey]?.[activity.id]);
    const note = state.notes[todayKey]?.[activity.id] || '';
    const noteButton = `<button class="activity-note-link" data-action="open-note" data-date="${todayKey}" data-activity="${escapeHTML(activity.id)}">${note ? `📝 ${escapeHTML(note)} <span>수정</span>` : '✎ 코멘트 추가'}</button>`;
    return `<div class="check-card activity-card ${done ? 'activity-done' : ''}" data-activity-card="${escapeHTML(activity.id)}"><button class="activity-drag-handle" type="button" data-drag-handle="${escapeHTML(activity.id)}" aria-label="${escapeHTML(activity.name)} 순서 이동 손잡이" title="끌어서 순서 변경"><svg viewBox="0 0 16 24" aria-hidden="true"><circle cx="5" cy="6" r="1.4"/><circle cx="11" cy="6" r="1.4"/><circle cx="5" cy="12" r="1.4"/><circle cx="11" cy="12" r="1.4"/><circle cx="5" cy="18" r="1.4"/><circle cx="11" cy="18" r="1.4"/></svg></button><div class="check-icon activity-icon">${escapeHTML(activity.icon || '✦')}</div><div class="check-copy"><p class="check-title">${escapeHTML(activity.name)}</p><p class="check-desc">${escapeHTML(activity.description || '오늘의 활동을 기록해요')}</p></div><button class="check-button ${done ? 'done' : ''}" data-action="toggle-activity" data-date="${todayKey}" data-activity="${escapeHTML(activity.id)}" aria-label="${escapeHTML(activity.name)} ${done ? '완료 취소' : '완료 체크'}">${done ? '✓ 완료' : '했어요'}</button><button class="activity-remove" data-action="request-delete" data-activity="${escapeHTML(activity.id)}" aria-label="${escapeHTML(activity.name)} 활동 삭제" title="활동 삭제">×</button>${noteButton}</div>`;
  }).join('');
  return `<section class="page">
    <div class="date-line"><p class="eyebrow">작은 기록이 쌓이는 곳</p><span class="today-date">${formatToday()}</span></div>
    <h1>오늘의 나를<br>기록해 볼까요?</h1>
    <p class="subtitle">잘한 일을 하나씩 체크해 보세요.<br>한 가지를 해낸 날도 충분히 멋져요.</p>
    <div class="hero-card summary-hero"><div class="hero-copy"><p class="hero-kicker">THIS MONTH</p><h2 class="hero-title">이번 달 기록이<br>차곡차곡 쌓이고 있어요</h2><p class="hero-detail">오늘 ${todayDone}개 · 이번 달 ${monthActivityTotal(currentYear, currentMonth)}개 활동</p></div><div class="hero-metric"><strong>${monthActiveDays}</strong><span>활동한 날</span><i>↗</i></div></div>
    ${renderCountdowns()}
    ${renderPersonalDeadlines()}
    <div class="section-heading activity-heading"><div><h2>오늘의 활동</h2><p>${todayDone} / ${state.activities.length}개 완료 · 손잡이를 끌어 순서 변경</p><p>완료 체크와 코멘트는 따로 기록해요. 코멘트는 선택이에요.</p></div><button class="add-activity-inline" data-action="open-add">+ 활동 추가</button></div>
    <div class="activity-list">${activityCards}</div>
    <div class="section-heading"><h2>나의 꾸준함</h2><a class="text-link" href="#calendar">자세히 보기 →</a></div>
    <div class="stats-grid"><div class="stat-card"><div class="stat-label"><span class="stat-symbol">✳</span>이번 달 활동일</div><div class="stat-number">${monthActiveDays}<span class="stat-unit">일</span></div></div><div class="stat-card"><div class="stat-label"><span class="stat-symbol">↗</span>이번 달 달성</div><div class="stat-number">${monthActivityTotal(currentYear, currentMonth)}<span class="stat-unit">회</span></div></div><div class="stat-card"><div class="stat-label"><span class="stat-symbol">♨</span>연속 기록</div><div class="stat-number">${streakCount()}<span class="stat-unit">일</span></div></div></div>
    <div class="section-heading"><div><h2>이번 달, 무엇을 했나</h2><p>이번 달 현재까지 활동한 날의 비율</p></div><a class="text-link" href="#growth">전체 추이 →</a></div>
    <div class="activity-breakdown-card">${renderMonthActivityBars(currentYear, currentMonth)}</div>
    <div class="section-heading"><h2>이번 주 한눈에</h2><a class="text-link" href="#calendar">날짜별 보기 →</a></div>
    <div class="week-card"><div class="week-row">${week.map((date) => { const count = dayCount(dateKey(date)); return `<div><div class="week-day">${DAYS_KO[date.getDay()]}</div><div class="week-dot ${count ? 'checked' : ''} ${dateKey(date) === todayKey ? 'today' : ''}">${count ? count : date.getDate()}</div></div>`; }).join('')}</div></div>
    <div class="quote-card"><strong>오늘도 충분히 잘하고 있어요</strong>모든 활동을 다 하지 않아도 괜찮아요. 오늘 해낸 한 가지를 기억해 주세요.</div>
  </section>`;
}

function renderCalendar() {
  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDay; i += 1) cells.push('<div class="calendar-cell empty"></div>');
  for (let day = 1; day <= days; day += 1) {
    const key = dateKey(new Date(year, month, day));
    const count = dayCount(key);
    const classes = ['calendar-cell', count ? 'checked' : '', key === todayKey ? 'today' : '', key === selectedCalendarDate ? 'selected' : ''].filter(Boolean).join(' ');
    cells.push(`<button class="${classes}" data-action="select-date" data-date="${key}" aria-label="${month + 1}월 ${day}일, 활동 ${count}개 기록${key === selectedCalendarDate ? ', 선택됨' : ''}"><span class="day-num">${day}</span>${count ? `<i class="day-count">${count}</i>` : ''}</button>`);
  }
  while (cells.length % 7) cells.push('<div class="calendar-cell empty"></div>');
  const daysLogged = monthDays(year, month).length;
  const totalLogged = monthActivityTotal(year, month);
  const selectedCount = dayCount(selectedCalendarDate);
  const selectedDate = parseDate(selectedCalendarDate);
  const archivedForDate = state.archivedActivities.filter((activity) => state.records[selectedCalendarDate]?.[activity.id]);
  const selectedActivities = [...state.activities, ...archivedForDate].map((activity) => {
    const done = Boolean(state.records[selectedCalendarDate]?.[activity.id]);
    const archived = state.archivedActivities.some((item) => item.id === activity.id);
    const note = state.notes[selectedCalendarDate]?.[activity.id] || '';
    const noteButton = done ? `<button class="activity-note-link calendar-note-link" data-action="open-note" data-date="${selectedCalendarDate}" data-activity="${escapeHTML(activity.id)}">${note ? `📝 ${escapeHTML(note)} <span>수정</span>` : '✎ 코멘트 남기기'}</button>` : '';
    return `<div class="date-activity-wrap"><button class="date-activity ${done ? 'done' : ''} ${archived ? 'archived' : ''}" ${archived ? 'disabled' : `data-action="toggle-activity" data-date="${selectedCalendarDate}" data-activity="${escapeHTML(activity.id)}"`}><span class="date-activity-icon">${escapeHTML(activity.icon || '✦')}</span><span>${escapeHTML(activity.name)}${archived ? '<small> · 보관됨</small>' : ''}</span><b>${archived ? '✓' : done ? '✓' : '+'}</b></button>${noteButton}</div>`;
  }).join('');
  return `<section class="page"><p class="eyebrow" style="margin-top:13px">한 달씩 차곡차곡</p><h1>기록 달력</h1><p class="subtitle">활동을 기록한 날을 골라 자세히 확인해요.</p>
    <div class="subnav"><div class="month-title"><h2>${year}</h2><span>${MONTHS_KO[month]}</span></div><div class="month-controls"><button data-action="month-prev" aria-label="이전 달">‹</button><button data-action="month-next" aria-label="다음 달">›</button></div></div>
    <div class="calendar-card"><div class="calendar-grid">${DAYS_KO.map((day) => `<div class="calendar-label">${day}</div>`).join('')}${cells.join('')}</div><div class="calendar-legend"><i class="legend-dot"></i>하루 활동 기록 <span>· 숫자는 완료한 활동 수</span></div></div>
    <div class="month-summary"><div class="summary-card"><span>이번 달 활동일</span><strong>${daysLogged}<small> / ${days}일</small></strong></div><div class="summary-card"><span>완료한 활동</span><strong>${totalLogged}<small> 회</small></strong></div></div>
    <div class="section-heading"><div><h2>${selectedDate.getMonth() + 1}월 ${selectedDate.getDate()}일 활동</h2><p>${selectedCount}개 완료</p></div><span class="eyebrow">날짜를 골라 수정</span></div>
    <div class="date-activity-list">${selectedActivities}</div>
    <div class="quote-card"><strong>한 칸 한 칸이 나만의 기록</strong>빠뜨린 날은 비워 두어도 괜찮아요. 오늘부터 다시 이어가면 돼요.</div>
  </section>`;
}

function renderGrowth() {
  const now = new Date();
  const year = now.getFullYear();
  const yearDays = activeDays().filter((key) => key.startsWith(`${year}-`));
  const yearChecks = yearDays.reduce((sum, key) => sum + dayCount(key), 0);
  const monthTotals = MONTHS_KO.map((_, month) => monthActivityTotal(year, month));
  const bestMonthIndex = monthTotals.indexOf(Math.max(...monthTotals));
  const activityHistory = [...state.activities, ...state.archivedActivities.filter((item) => activeDays().some((key) => state.records[key]?.[item.id]))];
  if (!activityHistory.some((item) => item.id === selectedHistoryActivityId)) selectedHistoryActivityId = activityHistory[0]?.id || '';
  const selectedActivity = activityHistory.find((item) => item.id === selectedHistoryActivityId);
  const selectedMonthCounts = MONTHS_KO.map((_, month) => selectedActivity ? activityCount(selectedActivity.id, monthDays(year, month)) : 0);
  const maxActivityMonth = Math.max(1, ...selectedMonthCounts);
  const yearChart = MONTHS_KO.map((label, month) => {
    const count = selectedMonthCounts[month];
    const height = count ? Math.max(8, Math.round(count / maxActivityMonth * 100)) : 3;
    return `<div class="year-bar-column"><strong>${count || ''}</strong><div class="year-bar-track"><i class="${month === now.getMonth() ? 'current' : ''}" style="height:${height}%"></i></div><span>${label}</span></div>`;
  }).join('');
  return `<section class="page"><p class="eyebrow" style="margin-top:13px">조금씩 쌓인 나의 시간</p><h1>성장 기록</h1><p class="subtitle">실제로 한 활동을 월별·활동별로 돌아봐요.</p>
    <div class="year-summary-grid"><div class="year-summary-card"><span>올해 활동 기록</span><strong>${yearChecks}<small>회</small></strong></div><div class="year-summary-card"><span>활동한 날</span><strong>${yearDays.length}<small>일</small></strong></div><div class="year-summary-card"><span>활동이 가장 많았던 달</span><strong>${yearChecks ? MONTHS_KO[bestMonthIndex] : '—'}<small>${yearChecks ? ` · ${monthTotals[bestMonthIndex]}회` : ''}</small></strong></div></div>
    ${renderCountdowns(now)}
    <div class="section-heading"><div><h2>${year}년 활동별 월간 기록</h2><p>항목 하나를 골라 월별로 비교해요</p></div><a class="text-link" href="#calendar">달력 →</a></div>
    <label class="history-select-label" for="history-activity">비교할 활동</label><select id="history-activity" class="history-select" ${activityHistory.length ? '' : 'disabled'}>${activityHistory.map((activity) => `<option value="${escapeHTML(activity.id)}" ${activity.id === selectedHistoryActivityId ? 'selected' : ''}>${escapeHTML(activity.icon || '✦')} ${escapeHTML(activity.name)}</option>`).join('')}</select>
    <div class="year-chart-card"><div class="selected-chart-heading">${selectedActivity ? `<span>${escapeHTML(selectedActivity.icon || '✦')}</span> ${escapeHTML(selectedActivity.name)} <small>· 월별 체크 일수</small>` : '아직 추가된 활동이 없어요'}</div><div class="year-chart">${yearChart}</div><div class="chart-caption">막대와 숫자는 각 달에 이 활동을 체크한 날 수예요.</div></div>
    <div class="section-heading"><div><h2>활동별 올해 기록</h2><p>항목을 눌러 위 그래프에서 비교해요</p></div><a class="text-link" href="#today">활동 추가 →</a></div>
    <div class="growth-activity-list">${activityHistory.map((activity) => {
      const count = activityCount(activity.id, yearDays);
      const percent = yearChecks ? Math.round(count / yearChecks * 100) : 0;
      return `<button class="growth-activity ${activity.id === selectedHistoryActivityId ? 'selected' : ''}" data-action="select-history-activity" data-activity="${escapeHTML(activity.id)}"><span class="date-activity-icon">${escapeHTML(activity.icon || '✦')}</span><span>${escapeHTML(activity.name)}</span><div class="growth-activity-track"><i style="width:${percent}%"></i></div><strong>${count}<small>일</small></strong></button>`;
    }).join('')}</div>
    <div class="quote-card"><strong>${year}년, ${yearDays.length}일 동안 ${yearChecks}개 활동을 기록했어요</strong>달력에서는 날짜를 눌러 그날 무엇을 했는지 확인할 수 있어요.</div>
  </section>`;
}

function renderNotes() {
  const activityMap = new Map([...state.activities, ...state.archivedActivities].map((activity) => [activity.id, activity]));
  const activitiesWithNotes = [...state.activities, ...state.archivedActivities.filter((activity) => Object.values(state.notes).some((byActivity) => byActivity?.[activity.id]))];
  if (selectedNoteActivityId !== 'all' && !activityMap.has(selectedNoteActivityId)) selectedNoteActivityId = 'all';
  const notes = Object.entries(state.notes).flatMap(([date, byActivity]) => Object.entries(byActivity || {}).filter(([activityId, note]) => typeof note === 'string' && note.trim() && (selectedNoteActivityId === 'all' || selectedNoteActivityId === activityId)).map(([activityId, note]) => ({ date, activityId, note, activity: activityMap.get(activityId) }))).sort((a, b) => b.date.localeCompare(a.date));
  const cards = notes.map(({ date, activityId, note, activity }) => {
    const dateLabel = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(parseDate(date));
    return `<button class="note-entry" data-action="open-note" data-date="${date}" data-activity="${escapeHTML(activityId)}"><span class="note-entry-date">${dateLabel}</span><span class="note-entry-title"><i>${escapeHTML(activity?.icon || '✦')}</i>${escapeHTML(activity?.name || activityId)}</span><span class="note-entry-text">${escapeHTML(note)}</span><span class="note-entry-edit">메모 보기·수정 →</span></button>`;
  }).join('');
  return `<section class="page"><p class="eyebrow" style="margin-top:13px">활동하며 남긴 생각</p><h1>내 메모</h1><p class="subtitle">활동별로 모아 보고, 날짜를 눌러 다시 수정할 수 있어요.</p><label class="notes-filter-label" for="notes-activity">활동별로 보기</label><select id="notes-activity" class="notes-filter"><option value="all" ${selectedNoteActivityId === 'all' ? 'selected' : ''}>모든 활동</option>${activitiesWithNotes.map((activity) => `<option value="${escapeHTML(activity.id)}" ${selectedNoteActivityId === activity.id ? 'selected' : ''}>${escapeHTML(activity.icon || '✦')} ${escapeHTML(activity.name)}</option>`).join('')}</select><div class="notes-list">${cards || `<div class="empty-state">${selectedNoteActivityId === 'all' ? '아직 남긴 메모가 없어요.' : '이 활동에 남긴 메모가 없어요.'}</div>`}</div></section>`;
}

function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}

function renderActivityManager() {
  const managedList = document.getElementById('managed-list');
  const archivedList = document.getElementById('archived-list');
  if (!managedList || !archivedList) return;
  managedList.innerHTML = `<div class="archive-heading">현재 활동 · 이름 수정</div>${state.activities.map((activity) => `<div class="managed-activity-row"><span class="date-activity-icon">${escapeHTML(activity.icon || '✦')}</span><span class="managed-activity-name">${escapeHTML(activity.name)}</span><button type="button" data-action="edit-activity" data-activity="${escapeHTML(activity.id)}">이름 수정</button></div>`).join('') || '<p class="archive-empty">현재 등록된 활동이 없어요.</p>'}`;
  archivedList.innerHTML = state.archivedActivities.length
    ? `<div class="archive-heading">보관한 활동</div>${state.archivedActivities.map((activity) => `<div class="managed-activity-row"><span class="date-activity-icon">${escapeHTML(activity.icon || '✦')}</span><span class="managed-activity-name">${escapeHTML(activity.name)}</span><button type="button" data-action="edit-activity" data-activity="${escapeHTML(activity.id)}">이름 수정</button><button type="button" data-action="restore-activity" data-activity="${escapeHTML(activity.id)}">복원</button></div>`).join('')}`
    : '<p class="archive-empty">삭제한 활동은 여기에 보관돼요.</p>';
}

function toggleActivity(date, activityId) {
  if (!state.records[date]) state.records[date] = {};
  const wasDone = Boolean(state.records[date][activityId]);
  if (wasDone) delete state.records[date][activityId];
  else state.records[date][activityId] = true;
  if (!Object.keys(state.records[date]).length) delete state.records[date];
  saveState();
  render();
  showToast(wasDone ? '활동 체크를 취소했어요' : '활동을 기록했어요');
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, date, activity } = button.dataset;
  if (action === 'toggle-activity') toggleActivity(date, activity);
  if (action === 'select-date') { selectedCalendarDate = date; render(); }
  if (action === 'open-add') { renderActivityManager(); document.getElementById('activity-dialog').showModal(); }
  if (action === 'open-deadline') { document.getElementById('deadline-form').reset(); document.getElementById('deadline-dialog').showModal(); }
  if (action === 'open-note') {
    const dialog = document.getElementById('activity-note-dialog');
    const activityInfo = [...state.activities, ...state.archivedActivities].find((item) => item.id === activity);
    dialog.dataset.date = date;
    dialog.dataset.activity = activity;
    document.getElementById('activity-note-date').textContent = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }).format(parseDate(date));
    document.getElementById('activity-note-name').textContent = activityInfo?.name || activity;
    document.getElementById('activity-note-icon').textContent = activityInfo?.icon || '✎';
    const noteInput = document.getElementById('activity-note-text');
    noteInput.value = state.notes[date]?.[activity] || '';
    document.getElementById('activity-note-count').textContent = noteInput.value.length;
    dialog.showModal();
  }
  if (action === 'select-history-activity') { selectedHistoryActivityId = activity; render(); }
  if (action === 'remove-deadline') {
    const deadline = state.deadlines.find((item) => item.id === button.dataset.id);
    if (!deadline || !window.confirm(`“${deadline.name}” D-day를 삭제할까요?`)) return;
    state.deadlines = state.deadlines.filter((item) => item.id !== deadline.id);
    saveState(); render(); showToast('D-day를 삭제했어요');
  }
  if (action === 'request-delete') {
    const activityToDelete = state.activities.find((item) => item.id === activity);
    if (!activityToDelete) return;
    pendingDeleteActivityId = activity;
    document.getElementById('delete-activity-name').textContent = activityToDelete.name;
    document.getElementById('delete-activity-dialog').showModal();
  }
  if (action === 'edit-activity') {
    const activityToEdit = [...state.activities, ...state.archivedActivities].find((item) => item.id === activity);
    if (!activityToEdit) return;
    const dialog = document.getElementById('activity-rename-dialog');
    dialog.dataset.activity = activity;
    document.getElementById('activity-rename-name').value = activityToEdit.name;
    dialog.showModal();
    document.getElementById('activity-rename-name').focus();
    document.getElementById('activity-rename-name').select();
  }
  if (action === 'restore-activity') {
    const archivedIndex = state.archivedActivities.findIndex((item) => item.id === activity);
    if (archivedIndex < 0) return;
    const [restored] = state.archivedActivities.splice(archivedIndex, 1);
    state.activities.push(restored);
    saveState(); renderActivityManager(); render();
    showToast(`${restored.name} 활동을 복원했어요`);
  }
  if (action === 'month-prev') {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1);
    selectedCalendarDate = dateKey(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1)); render();
  }
  if (action === 'month-next') {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1);
    selectedCalendarDate = dateKey(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1)); render();
  }
});

document.addEventListener('pointerdown', (event) => {
  const handle = event.target.closest('[data-drag-handle]');
  if (!handle || (event.pointerType === 'mouse' && event.button !== 0)) return;
  const card = handle.closest('[data-activity-card]');
  if (!card) return;
  activityDrag = { id: card.dataset.activityCard, pointerId: event.pointerId, list: card.parentElement, startY: event.clientY, moved: false };
  card.classList.add('dragging');
  handle.setPointerCapture(event.pointerId);
  event.preventDefault();
});

document.addEventListener('pointermove', (event) => {
  if (!activityDrag || event.pointerId !== activityDrag.pointerId) return;
  const currentCard = activityDrag.list.querySelector(`[data-activity-card="${CSS.escape(activityDrag.id)}"]`);
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-activity-card]');
  if (!currentCard || !target || target.parentElement !== activityDrag.list || target === currentCard) return;
  if (Math.abs(event.clientY - activityDrag.startY) > 4) activityDrag.moved = true;
  if (!activityDrag.moved) return;
  const after = event.clientY > target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
  if (after && target.nextElementSibling !== currentCard) target.after(currentCard);
  else if (!after && target.previousElementSibling !== currentCard) target.before(currentCard);
});

function finishActivityDrag(event) {
  if (!activityDrag || event.pointerId !== activityDrag.pointerId) return;
  const drag = activityDrag;
  activityDrag = null;
  const cards = [...drag.list.querySelectorAll('[data-activity-card]')];
  cards.forEach((card) => card.classList.remove('dragging'));
  if (!drag.moved) return;
  const byId = new Map(state.activities.map((item) => [item.id, item]));
  state.activities = cards.map((card) => byId.get(card.dataset.activityCard)).filter(Boolean);
  saveState();
  render();
  showToast('활동 순서를 저장했어요');
}
document.addEventListener('pointerup', finishActivityDrag);
document.addEventListener('pointercancel', finishActivityDrag);

window.addEventListener('hashchange', render);
document.getElementById('backup-button').addEventListener('click', () => document.getElementById('backup-dialog').showModal());
document.getElementById('export-button').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 4, exportedAt: new Date().toISOString(), activities: state.activities, archivedActivities: state.archivedActivities, records: state.records, notes: state.notes, deadlines: state.deadlines }, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `haru-growth-backup-${todayKey}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  document.getElementById('backup-message').textContent = '백업 파일을 저장했어요.';
});
document.getElementById('import-input').addEventListener('change', async (event) => {
  const [file] = event.target.files || [];
  if (!file) return;
  try {
    const imported = normalizeState(JSON.parse(await file.text()));
    const validRecords = Object.fromEntries(Object.entries(imported.records).filter(([date, values]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && values && typeof values === 'object').map(([date, values]) => [date, Object.fromEntries(Object.entries(values).filter(([, done]) => done === true))]));
    const mergedActivities = [...state.activities];
    let mergedArchived = [...state.archivedActivities];
    imported.activities.forEach((item) => {
      if (!item || !item.id || mergedActivities.some((current) => current.id === item.id)) return;
      mergedArchived = mergedArchived.filter((current) => current.id !== item.id);
      mergedActivities.push(item);
    });
    imported.archivedActivities.forEach((item) => {
      if (item && item.id && !mergedActivities.some((current) => current.id === item.id) && !mergedArchived.some((current) => current.id === item.id)) mergedArchived.push(item);
    });
    state.activities = mergedActivities;
    state.archivedActivities = mergedArchived;
    const importedDeadlines = Array.isArray(imported.deadlines) ? imported.deadlines : [];
    const knownDeadlineIds = new Set(state.deadlines.map((item) => item.id));
    importedDeadlines.forEach((item) => { if (item && item.id && item.name && item.date && !knownDeadlineIds.has(item.id)) { state.deadlines.push(item); knownDeadlineIds.add(item.id); } });
    Object.entries(imported.notes).forEach(([date, activityNotes]) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !activityNotes || typeof activityNotes !== 'object') return;
      const validNotes = Object.fromEntries(Object.entries(activityNotes).filter(([, note]) => typeof note === 'string' && note.trim()).map(([id, note]) => [id, note.slice(0, 1000)]));
      state.notes[date] = { ...(state.notes[date] || {}), ...validNotes };
    });
    Object.entries(validRecords).forEach(([date, values]) => { state.records[date] = { ...(state.records[date] || {}), ...values }; });
    saveState(); render();
    const importedChecks = Object.values(validRecords).reduce((sum, values) => sum + Object.keys(values).length, 0);
    document.getElementById('backup-message').textContent = `${importedChecks}개 활동 기록을 불러왔어요.`;
  } catch { document.getElementById('backup-message').textContent = '백업 파일을 읽지 못했어요. 파일을 확인해 주세요.'; }
  event.target.value = '';
});

document.getElementById('activity-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const nameInput = document.getElementById('activity-name');
  const iconInput = document.getElementById('activity-icon');
  const name = nameInput.value.trim();
  const icon = iconInput.value.trim() || '✦';
  if (!name) { nameInput.focus(); return; }
  const id = `custom-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
  state.activities.push({ id, name, icon, description: '오늘의 활동을 기록해요' });
  saveState();
  document.getElementById('activity-dialog').close();
  nameInput.value = '';
  iconInput.value = '';
  updateEmojiSelection();
  render();
  showToast(`${name} 활동을 추가했어요`);
});

document.getElementById('activity-rename-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const dialog = document.getElementById('activity-rename-dialog');
  const activityId = dialog.dataset.activity;
  const nameInput = document.getElementById('activity-rename-name');
  const name = nameInput.value.trim();
  const activityToEdit = [...state.activities, ...state.archivedActivities].find((item) => item.id === activityId);
  if (!name || !activityToEdit) { nameInput.focus(); return; }
  activityToEdit.name = name;
  saveState();
  dialog.close();
  renderActivityManager();
  render();
  showToast(`활동 이름을 “${name}”으로 바꿨어요`);
});

document.getElementById('deadline-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = document.getElementById('deadline-name').value.trim();
  const date = document.getElementById('deadline-date').value;
  if (!name || !date) return;
  const id = `deadline-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
  state.deadlines.push({ id, name, date });
  saveState();
  document.getElementById('deadline-dialog').close();
  render();
  showToast(`${name} D-day를 저장했어요`);
});

document.getElementById('activity-note-text').addEventListener('input', (event) => {
  document.getElementById('activity-note-count').textContent = event.target.value.length;
});
document.addEventListener('change', (event) => {
  if (event.target.id === 'notes-activity') {
    selectedNoteActivityId = event.target.value;
    render();
    return;
  }
  if (event.target.id !== 'history-activity') return;
  selectedHistoryActivityId = event.target.value;
  render();
});
document.getElementById('save-activity-note').addEventListener('click', () => {
  const dialog = document.getElementById('activity-note-dialog');
  const date = dialog.dataset.date;
  const activity = dialog.dataset.activity;
  const note = document.getElementById('activity-note-text').value.trim().slice(0, 1000);
  if (!state.notes[date]) state.notes[date] = {};
  if (note) state.notes[date][activity] = note;
  else delete state.notes[date][activity];
  if (!Object.keys(state.notes[date]).length) delete state.notes[date];
  saveState();
  dialog.close();
  render();
  showToast(note ? '활동 코멘트를 저장했어요' : '활동 코멘트를 지웠어요');
});

function updateEmojiSelection() {
  const selected = document.getElementById('activity-icon').value.trim();
  document.querySelectorAll('#emoji-picker [data-emoji]').forEach((button) => {
    const isSelected = button.dataset.emoji === selected;
    button.classList.toggle('selected', isSelected);
    button.setAttribute('aria-pressed', String(isSelected));
  });
}
document.getElementById('emoji-picker').addEventListener('click', (event) => {
  const choice = event.target.closest('[data-emoji]');
  if (!choice) return;
  document.getElementById('activity-icon').value = choice.dataset.emoji;
  updateEmojiSelection();
});
document.getElementById('activity-icon').addEventListener('input', updateEmojiSelection);

document.getElementById('confirm-delete-button').addEventListener('click', () => {
  const index = state.activities.findIndex((item) => item.id === pendingDeleteActivityId);
  if (index < 0) return;
  const [removed] = state.activities.splice(index, 1);
  state.archivedActivities.push(removed);
  saveState();
  document.getElementById('delete-activity-dialog').close();
  pendingDeleteActivityId = null;
  render();
  showToast(`${removed.name} 활동을 보관했어요`);
});
document.getElementById('delete-activity-dialog').addEventListener('close', () => { pendingDeleteActivityId = null; });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((error) => console.info('오프라인 준비를 건너뜁니다.', error)));
}
render();
