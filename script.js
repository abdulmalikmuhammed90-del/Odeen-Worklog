// Supabase Auth supplies the signed-in identity; Postgres RLS limits visible rows.
const config = window.ODEEN_SUPABASE_CONFIG;
if (!config?.url || !config?.publishableKey || !window.supabase?.createClient) {
  throw new Error('Supabase setup is incomplete. Check the client script and supabase-config.js.');
}

const db = window.supabase.createClient(config.url, config.publishableKey, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
});
const authView = document.querySelector('#auth-view');
const appShell = document.querySelector('#app-shell');
const signInForm = document.querySelector('#sign-in-form');
const authMessage = document.querySelector('#auth-message');
const passwordInput = document.querySelector('#password');
const passwordToggle = document.querySelector('#toggle-password');
const form = document.querySelector('#work-form');
const recordsBody = document.querySelector('#records-body');
const searchInput = document.querySelector('#search');
const dateFilter = document.querySelector('#filter-date');
const statusFilter = document.querySelector('#filter-status');
const weekFilter = document.querySelector('#filter-week');
const exportHistoryButton = document.querySelector('#export-work-history');
const managerWeeklyPanel = document.querySelector('#manager-weekly-panel');
const managerClientName = document.querySelector('#manager-client-name');
const managerOrderCount = document.querySelector('#manager-order-count');
const managerWeeklyForm = document.querySelector('#manager-weekly-form');
const managerWeekInput = document.querySelector('#manager-week');
const pieceworkRates = { Trouser: 1500, Top: 2000, Cap: 500 };
const staffPieceworkRates = { MALNAZ: { Top: 3500 } };
const nairaFormat = new Intl.NumberFormat('en-NG', {
  style: 'currency', currency: 'NGN', maximumFractionDigits: 0
});
let records = [];
let managerWeeklyLogs = [];
let profile = null;
let toastTimer;
let sessionRun = 0;

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDate(value) {
  if (!value) return '—';
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-NG', {
    day: '2-digit', month: 'short', year: 'numeric'
  });
}

function getPieceworkRate(record) {
  const staffName = String(record.staff || '').trim().toUpperCase();
  const staffRates = staffPieceworkRates[staffName];
  if (staffRates?.[record.category]) return staffRates[record.category];

  const hasSonLabel = String(record.description || '').toLowerCase().includes('son');
  if (hasSonLabel && record.category === 'Trouser') return 800;
  if (hasSonLabel && record.category === 'Top') return 1300;
  return pieceworkRates[record.category];
}

function addCell(row, className, value) {
  const cell = document.createElement('td');
  if (className) cell.className = className;
  cell.textContent = value;
  row.append(cell);
  return cell;
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase();
}

function weekStart(dateValue) {
  const date = new Date(`${dateValue}T12:00:00`);
  date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  return localDateString(date);
}

function weekEnd(start) {
  const endDate = new Date(`${start}T12:00:00`);
  endDate.setDate(endDate.getDate() + 6);
  return localDateString(endDate);
}

function renderManagerWeeklyLogs() {
  const body = document.querySelector('#manager-weekly-body');
  body.replaceChildren();
  let currentWeek = '';
  let weekEntryNumber = 0;
  managerWeeklyLogs.forEach(log => {
    if (log.week_start !== currentWeek) {
      currentWeek = log.week_start;
      weekEntryNumber = 1;
    } else {
      weekEntryNumber += 1;
    }
    const row = document.createElement('tr');
    addCell(row, 'week-label', `${formatDate(log.week_start)} – ${formatDate(weekEnd(log.week_start))}`);
    addCell(row, 'manager-sequence', String(weekEntryNumber));
    addCell(row, '', log.client_name);
    addCell(row, 'manager-qty-value', Number(log.order_count).toLocaleString());
    addCell(row, '', new Date(log.updated_at).toLocaleString('en-NG', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }));
    const actionCell = document.createElement('td');
    const clearButton = document.createElement('button');
    clearButton.type = 'button';
    clearButton.className = 'delete-button';
    clearButton.textContent = '×';
    clearButton.title = 'Clear saved log';
    clearButton.setAttribute('aria-label', `Clear saved log for ${log.client_name}, week of ${formatDate(log.week_start)}`);
    clearButton.addEventListener('click', () => deleteManagerWeeklyLog(log.id, log.client_name, log.week_start));
    actionCell.append(clearButton);
    row.append(actionCell);
    body.append(row);
  });
  document.querySelector('#manager-weekly-empty').classList.toggle('hidden', managerWeeklyLogs.length > 0);
}

function showToast(message, isError = false) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.toggle('toast-error', isError);
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

function setAuthMessage(message, isSuccess = false) {
  authMessage.textContent = message;
  authMessage.classList.toggle('success', isSuccess);
}

async function getProfile(userId) {
  const { data, error } = await db.from('profiles')
    .select('id, display_name, department, role')
    .eq('id', userId)
    .single();
  if (error) throw error;
  return data;
}

async function loadRecords() {
  const allRecords = [];
  const pageSize = 500;
  while (true) {
    const start = allRecords.length;
    const { data, error } = await db.from('work_records')
      .select('id, staff_id, staff_name, work_date, department, category, description, quantity, status, notes, created_at')
      .order('work_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(start, start + pageSize - 1);
    if (error) throw error;
    if (!data.length) break;
    allRecords.push(...data);
    if (data.length < pageSize) break;
  }
  records = allRecords.map(record => ({
    id: record.id,
    staffId: record.staff_id,
    staff: record.staff_name,
    date: record.work_date,
    department: record.department,
    category: record.category,
    description: record.description,
    quantity: record.quantity,
    status: record.status,
    notes: record.notes,
    createdAt: record.created_at
  }));
  renderRecords();
}

function exportWorkHistory() {
  if (profile?.role?.toLowerCase() !== 'manager') return;
  if (!records.length) return showToast('There are no work records to export.', true);
  const rows = [
    ['Work date', 'Staff name', 'Department', 'Category', 'Description', 'Quantity', 'Status', 'Notes', 'Created at', 'Record ID'],
    ...records.map(record => [record.date, record.staff, record.department, record.category,
      record.description, record.quantity, record.status, record.notes, record.createdAt, record.id])
  ];
  const csv = rows.map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `odeen-work-history-${localDateString()}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function loadManagerWeeklyLogs() {
  const { data, error } = await db.from('weekly_client_orders')
    .select('id, week_start, client_name, order_count, updated_at')
    .order('week_start', { ascending: false })
    .order('client_name', { ascending: true });
  if (error) throw error;
  managerWeeklyLogs = data;
  renderManagerWeeklyLogs();
}

function renderWorkRecordTotals(visibleRecords) {
  const totalsPanel = document.querySelector('#work-record-totals');
  const totalsBody = document.querySelector('#work-record-totals-body');
  totalsBody.replaceChildren();

  const totalsByStaff = new Map();
  visibleRecords.forEach(record => {
    if (!totalsByStaff.has(record.staff)) totalsByStaff.set(record.staff, 0);
    const rate = getPieceworkRate(record);
    if (!rate) return;
    totalsByStaff.set(record.staff, totalsByStaff.get(record.staff) + rate * Number(record.quantity || 0));
  });

  const sortedTotals = [...totalsByStaff.entries()].sort(([a], [b]) => a.localeCompare(b));
  sortedTotals.forEach(([staff, total]) => {
    const row = document.createElement('tr');
    addCell(row, '', staff);
    addCell(row, 'value-cell', nairaFormat.format(total));
    totalsBody.append(row);
  });

  if (profile?.role?.toLowerCase() === 'manager' && sortedTotals.length > 0) {
    const grandTotal = sortedTotals.reduce((sum, [, total]) => sum + total, 0);
    const totalRow = document.createElement('tr');
    totalRow.className = 'work-record-grand-total';
    addCell(totalRow, '', 'ALL USERS TOTAL');
    addCell(totalRow, 'value-cell', nairaFormat.format(grandTotal));
    totalsBody.append(totalRow);
  }

  totalsPanel.classList.toggle('hidden', totalsByStaff.size === 0);
}

function renderManagerDashboard() {
  if (profile?.role?.toLowerCase() !== 'manager') return;

  const activityDays = Array.from({ length: 7 }, (_, index) => {
    const day = new Date();
    day.setDate(day.getDate() - (6 - index));
    return localDateString(day);
  });
  const team = new Map();
  records.forEach(record => {
    const key = record.staffId || record.staff;
    if (!team.has(key)) {
      team.set(key, {
        name: record.staff,
        department: record.department || 'Department not specified',
        total: 0,
        completed: 0,
        inProgress: 0,
        units: 0,
        weeklyCounts: Array(7).fill(0)
      });
    }
    const member = team.get(key);
    member.total += 1;
    if (record.status === 'Completed') member.completed += 1;
    else member.inProgress += 1;
    member.units += Number(record.quantity || 0);
    const dayIndex = activityDays.indexOf(record.date);
    if (dayIndex >= 0) member.weeklyCounts[dayIndex] += 1;
  });

  const members = [...team.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const completedTotal = records.filter(record => record.status === 'Completed').length;
  const progressTotal = records.filter(record => record.status === 'In Progress').length;
  const unitsTotal = records.reduce((sum, record) => sum + Number(record.quantity || 0), 0);

  document.querySelector('#manager-staff-count').textContent = members.length.toLocaleString();
  document.querySelector('#manager-completed-total').textContent = completedTotal.toLocaleString();
  document.querySelector('#manager-progress-total').textContent = progressTotal.toLocaleString();
  document.querySelector('#manager-units-total').textContent = unitsTotal.toLocaleString();
  document.querySelector('#manager-team-count').textContent = members.length.toLocaleString();
  document.querySelector('#manager-dashboard-date').textContent = new Intl.DateTimeFormat('en-NG', {
    day: '2-digit', month: 'short', year: 'numeric'
  }).format(new Date());

  const teamList = document.querySelector('#manager-team-list');
  teamList.replaceChildren();
  members.forEach(member => {
    const card = document.createElement('article');
    card.className = 'manager-team-card';
    const avatar = document.createElement('span');
    avatar.className = 'manager-team-avatar';
    avatar.textContent = initials(member.name);

    const details = document.createElement('div');
    details.className = 'manager-team-details';
    const name = document.createElement('strong');
    name.textContent = member.name;
    const department = document.createElement('small');
    department.textContent = member.department;
    const summary = document.createElement('span');
    summary.className = 'manager-team-summary';
    summary.textContent = `${member.completed} completed · ${member.inProgress} in progress · ${member.units.toLocaleString()} units`;
    const trend = document.createElement('div');
    trend.className = 'manager-team-trend';
    const trendLabel = document.createElement('small');
    trendLabel.textContent = 'LAST 7 DAYS';
    const sparkline = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    sparkline.setAttribute('viewBox', '0 0 120 28');
    sparkline.setAttribute('preserveAspectRatio', 'none');
    sparkline.setAttribute('role', 'img');
    sparkline.setAttribute('aria-label', 'Daily work log activity during the last seven days');
    const peak = Math.max(1, ...member.weeklyCounts);
    const points = member.weeklyCounts.map((count, index) => `${index * 19 + 3},${24 - (count / peak) * 18}`).join(' ');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.setAttribute('points', points);
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '2');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    sparkline.append(line);
    trend.append(trendLabel, sparkline);
    details.append(name, department, summary, trend);

    const percentage = member.total ? Math.round(member.completed / member.total * 100) : 0;
    const ring = document.createElement('span');
    ring.className = 'manager-completion-ring';
    ring.style.setProperty('--completion', `${percentage}%`);
    ring.setAttribute('role', 'img');
    ring.setAttribute('aria-label', `${percentage}% of this member's work logs are marked completed`);
    const ringValue = document.createElement('span');
    ringValue.textContent = `${percentage}%`;
    ring.append(ringValue);
    card.append(avatar, details, ring);
    teamList.append(card);
  });
  document.querySelector('#manager-team-empty').classList.toggle('hidden', members.length > 0);

  const activityList = document.querySelector('#manager-activity-list');
  activityList.replaceChildren();
  [...records].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 6).forEach(record => {
    const item = document.createElement('article');
    item.className = 'manager-activity-item';
    const statusIcon = document.createElement('span');
    statusIcon.className = `manager-activity-icon ${record.status === 'Completed' ? 'is-completed' : 'is-progress'}`;
    statusIcon.textContent = record.status === 'Completed' ? '✓' : '◷';

    const details = document.createElement('div');
    details.className = 'manager-activity-details';
    const description = document.createElement('strong');
    description.textContent = record.description;
    const staff = document.createElement('small');
    staff.textContent = `${record.staff} · ${record.category} · ${Number(record.quantity || 0).toLocaleString()} units`;
    details.append(description, staff);

    const date = document.createElement('time');
    date.className = 'manager-activity-date';
    date.dateTime = record.createdAt || record.date;
    date.textContent = formatDate(record.date);
    item.append(statusIcon, details, date);
    activityList.append(item);
  });
  document.querySelector('#manager-activity-empty').classList.toggle('hidden', records.length > 0);

  const dailyCounts = activityDays.map(day => records.filter(record => record.date === day).length);
  const maxDailyCount = Math.max(1, ...dailyCounts);
  document.querySelector('#manager-week-volume').textContent = dailyCounts.reduce((sum, count) => sum + count, 0).toLocaleString();
  const volumeChart = document.querySelector('#manager-volume-chart');
  volumeChart.replaceChildren();
  activityDays.forEach((day, index) => {
    const column = document.createElement('div');
    column.className = 'manager-volume-day';
    column.setAttribute('aria-label', `${new Intl.DateTimeFormat('en-NG', { weekday: 'long' }).format(new Date(`${day}T12:00:00`))}: ${dailyCounts[index]} work logs`);
    const value = document.createElement('span');
    value.className = 'manager-volume-value';
    value.textContent = dailyCounts[index].toLocaleString();
    const track = document.createElement('span');
    track.className = 'manager-volume-track';
    const bar = document.createElement('span');
    bar.className = 'manager-volume-bar';
    bar.style.setProperty('--bar-height', `${dailyCounts[index] ? Math.max(8, dailyCounts[index] / maxDailyCount * 100) : 3}%`);
    track.append(bar);
    const label = document.createElement('small');
    label.textContent = new Intl.DateTimeFormat('en-NG', { weekday: 'short' }).format(new Date(`${day}T12:00:00`));
    column.append(value, track, label);
    volumeChart.append(column);
  });
}

function renderRecords() {
  const query = searchInput.value.trim().toLowerCase();
  const chosenDate = dateFilter.value;
  const chosenStatus = statusFilter.value;
  const chosenWeek = weekFilter.value ? weekStart(weekFilter.value) : '';
  const visibleRecords = records.filter(record => {
    const searchable = `${record.staff} ${record.department} ${record.category} ${record.description} ${record.notes}`.toLowerCase();
    return (!query || searchable.includes(query)) && (!chosenDate || record.date === chosenDate) &&
      (!chosenStatus || record.status === chosenStatus) &&
      (!chosenWeek || (record.date >= chosenWeek && record.date <= weekEnd(chosenWeek)));
  }).sort((a, b) => b.date.localeCompare(a.date) || new Date(b.createdAt) - new Date(a.createdAt));

  recordsBody.replaceChildren();
  visibleRecords.forEach(record => {
    const row = document.createElement('tr');
    const staffCell = document.createElement('td');
    const staffWrap = document.createElement('div'); staffWrap.className = 'staff-cell';
    const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.textContent = initials(record.staff);
    const info = document.createElement('span'); info.className = 'staff-info';
    const name = document.createElement('strong'); name.textContent = record.staff;
    const role = document.createElement('small'); role.textContent = record.department;
    info.append(name, role); staffWrap.append(avatar, info); staffCell.append(staffWrap); row.append(staffCell);
    addCell(row, '', formatDate(record.date));
    addCell(row, 'category-label', record.category);
    const workCell = addCell(row, 'work-cell', record.description);
    if (record.notes) workCell.title = record.notes;
    addCell(row, 'qty-cell', String(record.quantity));
    const badgeCell = document.createElement('td');
    const badge = document.createElement('span'); badge.className = `badge ${record.status === 'Completed' ? 'completed' : 'progress'}`; badge.textContent = record.status;
    badgeCell.append(badge);
    if (record.status === 'In Progress') {
      const completeButton = document.createElement('button');
      completeButton.type = 'button';
      completeButton.className = 'complete-work-button';
      completeButton.textContent = 'Mark complete';
      completeButton.setAttribute('aria-label', `Mark ${record.staff}'s work record completed`);
      completeButton.addEventListener('click', () => markRecordCompleted(record.id, completeButton));
      badgeCell.append(completeButton);
    }
    row.append(badgeCell);
    const actionCell = document.createElement('td');
    const removeButton = document.createElement('button'); removeButton.type = 'button'; removeButton.className = 'delete-button'; removeButton.textContent = '×'; removeButton.setAttribute('aria-label', `Delete record for ${record.staff}`);
    removeButton.addEventListener('click', () => deleteRecord(record.id)); actionCell.append(removeButton); row.append(actionCell);
    recordsBody.append(row);
  });

  document.querySelector('#total-count').textContent = records.length;
  document.querySelector('#completed-count').textContent = records.filter(record => record.status === 'Completed').length;
  document.querySelector('#progress-count').textContent = records.filter(record => record.status === 'In Progress').length;
  document.querySelector('#units-count').textContent = records.reduce((sum, record) => sum + Number(record.quantity || 0), 0).toLocaleString();
  document.querySelector('#nav-count').textContent = records.length;
  document.querySelector('#visible-count').textContent = visibleRecords.length;
  document.querySelector('#empty-state').classList.toggle('hidden', records.length > 0);
  document.querySelector('#no-results').classList.toggle('hidden', records.length === 0 || visibleRecords.length > 0);
  renderWorkRecordTotals(visibleRecords);
  renderManagerDashboard();
}

async function showSignedInWorkspace(session) {
  const thisRun = ++sessionRun;
  if (!session) {
    profile = null;
    records = [];
    managerWeeklyLogs = [];
    managerWeeklyPanel.classList.add('hidden');
    appShell.classList.add('hidden');
    authView.classList.remove('hidden');
    return;
  }

  try {
    const signedInProfile = await getProfile(session.user.id);
    if (thisRun !== sessionRun) return;
    profile = signedInProfile;
    authView.classList.add('hidden');
    appShell.classList.remove('hidden');
    const isManager = profile.role?.toLowerCase() === 'manager';
    exportHistoryButton.classList.toggle('hidden', !isManager);
    appShell.classList.toggle('manager-mode', isManager);
    document.querySelector('#manager-dashboard').classList.toggle('hidden', !isManager);
    document.querySelector('#staff-metrics').classList.toggle('hidden', isManager);
    managerWeeklyPanel.classList.toggle('hidden', !isManager);
    managerWeeklyLogs = [];
    renderManagerWeeklyLogs();
    if (isManager) {
      managerWeekInput.value = weekStart(localDateString());
      managerClientName.value = '';
      managerOrderCount.value = '';
    }
    document.querySelector('#staff').value = profile.display_name;
    document.querySelector('#account-label').textContent = `${profile.display_name} · ${profile.role.toUpperCase()}`;
    if (profile.department && [...document.querySelector('#department').options].some(option => option.value === profile.department || option.text === profile.department)) {
      document.querySelector('#department').value = profile.department;
    }
    await loadRecords();
    if (isManager) {
      try {
        await loadManagerWeeklyLogs();
      } catch (error) {
        showToast(`Could not load weekly management records: ${error.message}`, true);
      }
    }
  } catch (error) {
    if (thisRun !== sessionRun) return;
    await db.auth.signOut();
    appShell.classList.add('hidden');
    authView.classList.remove('hidden');
    setAuthMessage(`Could not load your profile or records: ${error.message}`);
  }
}

async function deleteRecord(id) {
  if (!window.confirm('Delete this work record? This cannot be undone.')) return;
  const { error } = await db.from('work_records').delete().eq('id', id);
  if (error) return showToast(`Could not delete record: ${error.message}`, true);
  await loadRecords();
  showToast('Work record deleted.');
}

async function markRecordCompleted(id, button) {
  button.disabled = true;
  const { error } = await db.from('work_records').update({ status: 'Completed' }).eq('id', id);
  if (error) {
    button.disabled = false;
    return showToast(`Could not update work record: ${error.message}`, true);
  }
  await loadRecords();
  showToast('Work record marked completed.');
}

async function deleteManagerWeeklyLog(id, clientName, weekStartDate) {
  const week = formatDate(weekStartDate);
  if (!window.confirm(`Clear the saved order log for ${clientName} for the week of ${week}? This cannot be undone.`)) return;
  const { error } = await db.from('weekly_client_orders').delete().eq('id', id);
  if (error) return showToast(`Could not clear saved log: ${error.message}`, true);
  try {
    await loadManagerWeeklyLogs();
    showToast('Saved client order log cleared.');
  } catch (error) {
    showToast(`Cleared, but the register could not refresh: ${error.message}`, true);
  }
}

signInForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submitButton = signInForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  setAuthMessage('Signing in…', true);
  const data = new FormData(signInForm);
  const { data: result, error } = await db.auth.signInWithPassword({
    email: data.get('email').trim(),
    password: data.get('password')
  });
  submitButton.disabled = false;
  if (error) return setAuthMessage(error.message);
  signInForm.reset();
  setAuthMessage('Signed in.', true);
  await showSignedInWorkspace(result.session);
});

passwordToggle.addEventListener('click', () => {
  const isVisible = passwordInput.type === 'password';
  passwordInput.type = isVisible ? 'text' : 'password';
  passwordToggle.textContent = isVisible ? 'Hide' : 'Show';
  passwordToggle.setAttribute('aria-label', `${isVisible ? 'Hide' : 'Show'} password`);
  passwordToggle.setAttribute('aria-pressed', String(isVisible));
});

document.querySelector('#sign-out').addEventListener('click', async () => {
  const { error } = await db.auth.signOut();
  if (error) showToast(`Could not sign out: ${error.message}`, true);
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!profile) return showToast('Sign in before saving a record.', true);
  const data = new FormData(form);
  const record = {
    work_date: data.get('date'),
    department: data.get('department'),
    category: data.get('category'),
    description: data.get('description').trim(),
    quantity: Number(data.get('quantity')),
    status: data.get('status'),
    notes: data.get('notes').trim()
  };
  const saveButton = form.querySelector('button[type="submit"]');
  saveButton.disabled = true;
  const { error } = await db.from('work_records').insert(record);
  saveButton.disabled = false;
  if (error) return showToast(`Could not save record: ${error.message}`, true);
  form.reset();
  document.querySelector('#staff').value = profile.display_name;
  document.querySelector('#date').value = localDateString();
  if (profile.department && [...document.querySelector('#department').options].some(option => option.value === profile.department || option.text === profile.department)) {
    document.querySelector('#department').value = profile.department;
  }
  try {
    await loadRecords();
    showToast('Work record saved to the shared log.');
  } catch (error) {
    showToast(`Saved, but the list could not refresh: ${error.message}`, true);
  }
});

managerWeekInput.addEventListener('change', () => {
  if (!managerWeekInput.value) return;
  managerWeekInput.value = weekStart(managerWeekInput.value);
});

managerWeeklyForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (profile?.role?.toLowerCase() !== 'manager') return showToast('Only managers can save weekly management records.', true);
  const week = weekStart(managerWeekInput.value);
  const clientName = managerClientName.value.trim();
  const orderCount = Number(managerOrderCount.value);
  if (!managerWeekInput.value || !clientName || !Number.isInteger(orderCount) || orderCount < 1) {
    return showToast('Choose a week, enter a client name, and enter at least one order.', true);
  }

  const existingLog = managerWeeklyLogs.find(log => log.week_start === week && log.client_name.trim().toLowerCase() === clientName.toLowerCase());
  const weeklyLog = {
    ...(existingLog ? { id: existingLog.id } : {}),
    week_start: week,
    client_name: clientName,
    order_count: orderCount,
    updated_by: profile.id,
    updated_at: new Date().toISOString()
  };

  const saveButton = managerWeeklyForm.querySelector('button[type="submit"]');
  saveButton.disabled = true;
  const { error } = await db.from('weekly_client_orders').upsert(weeklyLog, { onConflict: 'id' });
  saveButton.disabled = false;
  if (error) return showToast(`Could not save weekly record: ${error.message}`, true);

  managerClientName.value = '';
  managerOrderCount.value = '';
  try {
    await loadManagerWeeklyLogs();
    showToast(existingLog ? 'Client order log updated.' : 'Client order log saved.');
  } catch (error) {
    showToast(`Saved, but the weekly record list could not refresh: ${error.message}`, true);
  }
});

[searchInput, dateFilter, statusFilter, weekFilter].forEach(control => control.addEventListener('input', renderRecords));
exportHistoryButton.addEventListener('click', exportWorkHistory);
document.querySelector('#clear-filters').addEventListener('click', () => {
  searchInput.value = '';
  dateFilter.value = '';
  statusFilter.value = '';
  weekFilter.value = '';
  renderRecords();
});

document.querySelector('#date').value = localDateString();
document.querySelector('#today-display').textContent = new Intl.DateTimeFormat('en-NG', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date());
document.querySelector('#year').textContent = new Date().getFullYear();

db.auth.onAuthStateChange((event, session) => {
  if (event !== 'INITIAL_SESSION') void showSignedInWorkspace(session);
});
db.auth.getSession().then(({ data, error }) => {
  if (error) setAuthMessage(`Could not check sign-in status: ${error.message}`);
  else void showSignedInWorkspace(data.session);
});
