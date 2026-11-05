import 'bootstrap/dist/css/bootstrap.min.css';
import { Modal } from 'bootstrap';
import 'htmx.org';
import './style.css';

type Role = 'farmer' | 'officer';
type Status = 'Pending' | 'Approved' | 'Rejected' | 'Released';
type Farmer = { id: string; name: string; username: string; password: string; contact: string; barangay: string; farmSize: number; crops: string[] };
type Program = { id: string; name: string; item: string; unit: string; quantity: number; slots: number; deadline: string; barangays: string[]; crops: string[]; minFarm: number; maxFarm: number; active: boolean };
type Application = { id: string; code: string; farmerId: string; programId: string; date: string; status: Status; reason: string; releaseDate?: string };
type Stock = { id: string; item: string; unit: string; quantity: number; threshold: number };
type Movement = { date: string; item: string; unit: string; type: string; quantity: number; reference: string };

const barangays = ['Bonuan Binloc', 'Bonuan Gueset', 'Poblacion', 'Talogtog'];
const farmers: Farmer[] = [
  { id: 'f-1', name: 'Juan Dela Cruz', username: 'juan', password: 'farmer123', contact: '09171234567', barangay: 'Bonuan Binloc', farmSize: 1.5, crops: ['Rice', 'Corn'] },
];
const programs: Program[] = [
  { id: 'p-1', name: 'Rice Seed Assistance', item: 'Hybrid rice seeds', unit: 'bag', quantity: 1, slots: 50, deadline: '2026-11-30', barangays, crops: ['Rice'], minFarm: 0, maxFarm: 99, active: true },
  { id: 'p-2', name: 'Fertilizer Support Program', item: 'Complete fertilizer', unit: 'bag', quantity: 1, slots: 50, deadline: '2026-11-20', barangays: ['Bonuan Binloc', 'Poblacion'], crops: ['Rice', 'Corn'], minFarm: 0, maxFarm: 99, active: true },
  { id: 'p-3', name: 'Corn Seed Assistance', item: 'Corn seeds', unit: 'kg', quantity: 2, slots: 80, deadline: '2026-11-25', barangays: ['Bonuan Binloc', 'Bonuan Gueset', 'Talogtog'], crops: ['Corn'], minFarm: 0, maxFarm: 99, active: true },
];
const stock: Stock[] = [
  { id: 's-1', item: 'Hybrid rice seeds', unit: 'bag', quantity: 12, threshold: 20 },
  { id: 's-2', item: 'Complete fertilizer', unit: 'bag', quantity: 8, threshold: 15 },
  { id: 's-3', item: 'Corn seeds', unit: 'kg', quantity: 64, threshold: 20 },
];
const applications: Application[] = [
  { id: 'a-1', code: 'ASMS-2026-00418', farmerId: 'f-1', programId: 'p-1', date: '2026-10-28', status: 'Released', reason: '', releaseDate: '2026-11-01' },
];
const movements: Movement[] = [
  { date: '2026-11-01', item: 'Hybrid rice seeds', unit: 'bag', type: 'Release', quantity: -1, reference: 'ASMS-2026-00418' },
];

let signedIn: { role: Role; farmerId?: string; name: string } | null = null;
let nextApplication = 2;
let nextProgram = 4;
let activeFarmerTab = 'home';
let activeOfficerTab = 'home';

const app = document.querySelector<HTMLDivElement>('#app')!;
const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const currentFarmer = () => farmers.find((farmer) => farmer.id === signedIn?.farmerId);
const getProgram = (id: string) => programs.find((program) => program.id === id);
const today = () => new Date().toISOString().slice(0, 10);
const statusBadge = (status: string) => `<span class="status-badge ${status.toLowerCase()}">${escapeHtml(status)}</span>`;
const card = (content: string, extra = '') => `<section class="surface-card ${extra}">${content}</section>`;
const stat = (value: number | string, label: string) => `<div class="surface-card stat-card"><div class="stat-number">${value}</div><div class="stat-label">${label}</div></div>`;
const selectBarangay = (id: string, selected = '') => `<select id="${id}" class="form-select">${barangays.map((item) => `<option ${selected === item ? 'selected' : ''}>${escapeHtml(item)}</option>`).join('')}</select>`;

function render() {
  app.innerHTML = `
    <header class="topbar">
      <div class="brand-mark" aria-hidden="true">🌾</div>
      <div class="brand-copy"><h1>Agriculture Subsidy Management System</h1><div>Municipal Agriculture Office <span class="brand-divider">·</span> Digital subsidy services</div></div>
      <div class="topbar-actions">
        <span class="api-indicator" id="apiStatus" hx-get="/api/health" hx-trigger="load" hx-swap="none"><span class="pulse"></span> Checking service</span>
        ${signedIn ? `<span class="user-chip">${escapeHtml(signedIn.name)} <span>· ${signedIn.role === 'farmer' ? 'Farmer' : 'Agriculture Officer'}</span></span><button class="btn btn-light btn-sm" data-action="logout">Log out</button>` : ''}
      </div>
    </header>
    <main class="container app-container">
      ${signedIn ? signedIn.role === 'farmer' ? renderFarmer() : renderOfficer() : renderAuth()}
      <footer class="app-footer">Agriculture Subsidy Management System <span>·</span> For municipal subsidy records and reporting</footer>
    </main>
    <div id="toastHost" class="toast-host" aria-live="polite"></div>
    <div class="modal fade" id="actionModal" tabindex="-1" aria-hidden="true"><div class="modal-dialog modal-dialog-centered modal-lg"><div class="modal-content" id="modalContent"></div></div></div>`;
  document.body.addEventListener('htmx:afterRequest', healthResponse as EventListener, { once: true });
}

function renderAuth() {
  return `<section class="auth-intro"><span class="eyebrow">AGRICULTURAL SUPPORT, MADE CLEAR</span><h2>Welcome to your municipal subsidy portal</h2><p>Access local programs, manage applications, and keep distribution records in one place.</p></section>
    <div class="row g-4 justify-content-center">
      <div class="col-lg-5">${card(`<div class="section-kicker">ACCOUNT ACCESS</div><h3>Sign in</h3><p class="muted">Choose your account role to continue to the correct workspace.</p>
        <form id="loginForm"><label class="form-label" for="loginRole">Account role</label><select class="form-select" id="loginRole"><option value="farmer">Farmer</option><option value="officer">Agriculture Officer</option></select>
        <label class="form-label mt-3" for="loginUsername">Username</label><input class="form-control" id="loginUsername" autocomplete="username" required placeholder="Enter your username">
        <label class="form-label mt-3" for="loginPassword">Password</label><input class="form-control" id="loginPassword" type="password" autocomplete="current-password" required placeholder="Enter your password">
        <div id="loginMessage" class="mt-3"></div><button class="btn btn-forest w-100 mt-4" type="submit">Sign in <span aria-hidden="true">→</span></button></form>
        <div class="demo-note"><strong>Prototype access</strong><br>Farmer: <code>juan / farmer123</code><br>Officer: <code>officer1 / officer123</code><small>Sample credentials and records are for interface demonstration only.</small></div>`)}
      </div>
      <div class="col-lg-5">${card(`<div class="section-kicker">NEW FARMER</div><h3>Create a farmer account</h3><p class="muted">Register your farm profile once. Use it when applying to open programs.</p>
        <form id="registerForm"><div class="row g-3"><div class="col-12"><label class="form-label" for="regName">Full name</label><input id="regName" class="form-control" required></div>
        <div class="col-md-6"><label class="form-label" for="regUsername">Username</label><input id="regUsername" class="form-control" required></div><div class="col-md-6"><label class="form-label" for="regContact">Contact number</label><input id="regContact" class="form-control" required></div>
        <div class="col-12"><label class="form-label" for="regPassword">Password</label><input id="regPassword" class="form-control" type="password" minlength="8" required></div>
        <div class="col-md-6"><label class="form-label" for="regBarangay">Barangay</label>${selectBarangay('regBarangay')}</div><div class="col-md-6"><label class="form-label" for="regFarm">Farm size (ha)</label><input id="regFarm" class="form-control" type="number" min="0" step="0.1" required></div>
        <div class="col-12"><label class="form-label" for="regCrops">Crops</label><input id="regCrops" class="form-control" placeholder="Rice, Corn" required></div></div>
        <div id="registerMessage" class="mt-3"></div><button class="btn btn-outline-forest w-100 mt-4" type="submit">Create farmer account</button></form>`)}
      </div>
    </div>`;
}

function renderFarmer() {
  const farmer = currentFarmer();
  if (!farmer) return '<div class="alert alert-warning">Farmer record not found. Please sign in again.</div>';
  const myApps = applications.filter((item) => item.farmerId === farmer.id);
  const openPrograms = programs.filter((program) => program.active && program.deadline >= today());
  const tabs = [['home', 'Overview'], ['programs', 'Open programs'], ['applications', 'My applications'], ['profile', 'My profile']];
  return `<section class="dashboard-hero"><div><span class="hero-label">FARMER DASHBOARD</span><h2>Good day, ${escapeHtml(farmer.name.split(' ')[0])}</h2><p>${escapeHtml(farmer.barangay)} <span>·</span> ${escapeHtml(farmer.crops.join(', '))} <span>·</span> ${farmer.farmSize} ha</p></div><div class="hero-art" aria-hidden="true">🌱</div></section>
    ${renderTabs('farmer', tabs, activeFarmerTab)}<div class="tab-content-area">${activeFarmerTab === 'home' ? renderFarmerHome(farmer, myApps, openPrograms) : activeFarmerTab === 'programs' ? renderFarmerPrograms(farmer) : activeFarmerTab === 'applications' ? renderMyApplications(myApps) : renderFarmerProfile(farmer)}</div>`;
}

function renderTabs(kind: Role, tabs: string[][], active: string) {
  return `<nav class="workspace-tabs" aria-label="${kind} workspace navigation">${tabs.map(([id, title]) => `<button class="workspace-tab ${active === id ? 'active' : ''}" data-tab-kind="${kind}" data-tab="${id}">${title}</button>`).join('')}</nav>`;
}

function renderFarmerHome(farmer: Farmer, myApps: Application[], openPrograms: Program[]) {
  const latest = [...myApps].reverse().slice(0, 4);
  return `<div class="row g-3 mb-4">${stat(openPrograms.length, 'Open subsidy programs')}${stat(myApps.filter((item) => item.status === 'Pending').length, 'Applications awaiting review')}${stat(myApps.filter((item) => item.status === 'Released').length, 'Subsidies released')}</div>
    <div class="row g-4"><div class="col-lg-7">${card(`<div class="card-heading"><div><div class="section-kicker">APPLICATION TRACKER</div><h3>Recent applications</h3></div><button class="btn btn-link" data-tab-kind="farmer" data-tab="applications">View all →</button></div>${latest.length ? `<div class="list-group list-group-flush">${latest.map((item) => { const p = getProgram(item.programId); return `<div class="list-group-item application-row"><div><strong>${escapeHtml(p?.name)}</strong><small>${item.status === 'Rejected' ? `Reason: ${escapeHtml(item.reason || 'See the officer for details')}` : `Submitted ${item.date}${item.code ? ` · Ref ${escapeHtml(item.code)}` : ''}`}</small></div>${statusBadge(item.status)}</div>`; }).join('')}</div>` : '<p class="empty-state">You have not submitted an application yet.</p>'}`)}</div>
    <div class="col-lg-5">${card(`<div class="section-kicker">FOR YOUR FARM</div><h3>Programs to explore</h3>${openPrograms.slice(0, 3).map((p) => `<div class="program-mini"><div class="program-icon">✳</div><div><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.item)} · ${p.quantity} ${escapeHtml(p.unit)} per farmer</small></div></div>`).join('') || '<p class="empty-state">No open programs right now.</p>'}<button class="btn btn-forest w-100 mt-3" data-tab-kind="farmer" data-tab="programs">Browse open programs</button>`)}
    ${card(`<div class="section-kicker">YOUR FARM PROFILE</div><h3>${escapeHtml(farmer.barangay)}</h3><p class="muted mb-1">${farmer.farmSize} hectares · ${escapeHtml(farmer.crops.join(', '))}</p><button class="btn btn-sm btn-outline-secondary mt-2" data-tab-kind="farmer" data-tab="profile">Review profile</button>`)}</div></div>`;
}

function renderFarmerPrograms(farmer: Farmer) {
  const open = programs.filter((program) => program.active && program.deadline >= today());
  return card(`<div class="card-heading"><div><div class="section-kicker">SUBSIDY CATALOG</div><h3>Open subsidy programs</h3><p class="muted mb-0">Eligibility decisions are made by an Agriculture Officer.</p></div></div>
    <div class="row g-3 mt-1">${open.map((program) => {
      const used = applications.filter((item) => item.programId === program.id && item.status !== 'Rejected').length;
      const mine = applications.some((item) => item.programId === program.id && item.farmerId === farmer.id && item.status !== 'Rejected');
      const cropOk = farmer.crops.some((crop) => program.crops.includes(crop));
      return `<div class="col-lg-6"><article class="program-card"><div class="d-flex justify-content-between gap-3"><div><span class="program-tag">${escapeHtml(program.item)}</span><h4>${escapeHtml(program.name)}</h4></div><span class="slots-tag">${Math.max(0, program.slots - used)} slots</span></div>
        <p class="muted">${program.quantity} ${escapeHtml(program.unit)} per farmer · Apply by ${program.deadline}</p><div class="eligibility-line"><span>${program.barangays.includes(farmer.barangay) ? '✓' : '!' } Barangay ${program.barangays.includes(farmer.barangay) ? 'covered' : 'not covered'}</span><span>${cropOk ? '✓' : '!'} Crop ${cropOk ? 'matches' : 'not listed'}</span></div>
        <div class="program-card-footer"><small>${escapeHtml(program.barangays.join(', '))}</small>${mine ? statusBadge('Applied') : used >= program.slots ? '<button class="btn btn-secondary btn-sm" disabled>Full</button>' : `<button class="btn btn-forest btn-sm" data-apply="${program.id}">Apply</button>`}</div></article></div>`;
    }).join('') || '<div class="col-12"><div class="empty-state">There are no open subsidy programs at this time.</div></div>'}</div>`);
}

function renderMyApplications(myApps: Application[]) {
  return card(`<div class="section-kicker">APPLICATION PORTAL</div><h3>My applications</h3><div class="table-responsive mt-3"><table class="table align-middle"><thead><tr><th>Reference</th><th>Program</th><th>Submitted</th><th>Status</th><th>Update</th></tr></thead><tbody>${[...myApps].reverse().map((item) => `<tr><td>${item.code ? `<span class="reference-code">${escapeHtml(item.code)}</span>` : '—'}</td><td><strong>${escapeHtml(getProgram(item.programId)?.name)}</strong></td><td>${item.date}</td><td>${statusBadge(item.status)}</td><td>${item.status === 'Rejected' ? escapeHtml(item.reason || 'No reason recorded') : item.releaseDate ? `Released ${item.releaseDate}` : item.status === 'Approved' ? 'Present reference code and ID in person' : 'Waiting for officer review'}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-state">No applications have been submitted.</td></tr>'}</tbody></table></div><p class="small muted mb-0">Status updates appear when you open or refresh your dashboard. Farmer identity is confirmed in person at release.</p>`);
}

function renderFarmerProfile(farmer: Farmer) {
  return card(`<div class="section-kicker">FARMER PROFILE</div><h3>My farm details</h3><p class="muted">This profile is used to check program eligibility when you apply.</p><form id="profileForm"><div class="row g-3"><div class="col-md-6"><label class="form-label">Full name</label><input class="form-control" name="name" value="${escapeHtml(farmer.name)}" required></div><div class="col-md-6"><label class="form-label">Contact number</label><input class="form-control" name="contact" value="${escapeHtml(farmer.contact)}" required></div><div class="col-md-6"><label class="form-label">Barangay</label>${selectBarangay('profileBarangay', farmer.barangay)}</div><div class="col-md-6"><label class="form-label">Farm size (ha)</label><input class="form-control" name="farmSize" type="number" min="0" step="0.1" value="${farmer.farmSize}" required></div><div class="col-12"><label class="form-label">Crops (comma-separated)</label><input class="form-control" name="crops" value="${escapeHtml(farmer.crops.join(', '))}" required></div></div><button class="btn btn-forest mt-4">Save profile</button></form>`);
}

function renderOfficer() {
  const pending = applications.filter((item) => item.status === 'Pending');
  const approved = applications.filter((item) => item.status === 'Approved');
  const lowStock = stock.filter((item) => item.quantity <= item.threshold);
  const tabs = [['home', 'Overview'], ['farmers', 'Farmer directory'], ['programs', 'Subsidy catalog'], ['applications', 'Applications'], ['stock', 'Stock inventory'], ['reports', 'Reports']];
  return `<section class="dashboard-hero officer-hero"><div><span class="hero-label">AGRICULTURE OFFICER WORKSPACE</span><h2>Municipal Agriculture Office</h2><p>Manage farmer records, programs, applications, releases, and inventory.</p></div><div class="hero-art" aria-hidden="true">🌾</div></section>
    ${renderTabs('officer', tabs, activeOfficerTab)}<div class="tab-content-area">${activeOfficerTab === 'home' ? renderOfficerHome(pending, approved, lowStock) : activeOfficerTab === 'farmers' ? renderDirectory() : activeOfficerTab === 'programs' ? renderProgramCatalog() : activeOfficerTab === 'applications' ? renderOfficerApplications() : activeOfficerTab === 'stock' ? renderInventory() : renderReports()}</div>`;
}

function renderOfficerHome(pending: Application[], approved: Application[], lowStock: Stock[]) {
  return `<div class="row g-3 mb-4">${stat(farmers.length, 'Registered farmers')}${stat(pending.length, 'Pending applications')}${stat(approved.length, 'Approved for release')}${stat(lowStock.length, 'Low-stock alerts')}</div><div class="row g-4"><div class="col-lg-8">${card(`<div class="card-heading"><div><div class="section-kicker">NEEDS ATTENTION</div><h3>Pending application review</h3></div><button class="btn btn-link" data-tab-kind="officer" data-tab="applications">All applications →</button></div>${pending.length ? `<div class="table-responsive"><table class="table align-middle"><thead><tr><th>Farmer</th><th>Program</th><th>Eligibility</th><th></th></tr></thead><tbody>${pending.slice(0, 6).map((item) => `<tr><td><strong>${escapeHtml(farmers.find((farmer) => farmer.id === item.farmerId)?.name)}</strong><small class="d-block text-secondary">${escapeHtml(farmers.find((farmer) => farmer.id === item.farmerId)?.barangay)}</small></td><td>${escapeHtml(getProgram(item.programId)?.name)}</td><td>${eligibility(item).pass ? statusBadge('Eligible') : statusBadge('Review')}</td><td><button class="btn btn-sm btn-forest" data-review="${item.id}">Review</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty-state">No applications are waiting for review.</div>'}`)}</div><div class="col-lg-4">${card(`<div class="section-kicker">INVENTORY WATCH</div><h3>Stock alerts</h3>${lowStock.map((item) => `<div class="stock-alert"><span class="alert-dot"></span><div><strong>${escapeHtml(item.item)}</strong><small>${item.quantity} ${escapeHtml(item.unit)} remaining · threshold ${item.threshold}</small></div></div>`).join('') || '<p class="empty-state">All stock balances are above their thresholds.</p>'}<button class="btn btn-outline-forest btn-sm mt-3" data-tab-kind="officer" data-tab="stock">Open stock inventory</button>`)}</div></div>`;
}

function renderDirectory() {
  return card(`<div class="card-heading"><div><div class="section-kicker">USER ACCOUNTS</div><h3>Farmer directory</h3><p class="muted mb-0">Search profiles by name, barangay, or crop.</p></div></div><input id="farmerSearch" class="form-control directory-search" placeholder="Search farmers…"><div id="farmerTable" class="table-responsive mt-3">${farmerRows('')}</div>`);
}
function farmerRows(query: string) {
  const filtered = farmers.filter((farmer) => `${farmer.name} ${farmer.barangay} ${farmer.crops.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  return `<table class="table align-middle"><thead><tr><th>Farmer</th><th>Contact</th><th>Barangay</th><th>Farm size</th><th>Crops</th></tr></thead><tbody>${filtered.map((farmer) => `<tr><td><strong>${escapeHtml(farmer.name)}</strong></td><td>${escapeHtml(farmer.contact)}</td><td>${escapeHtml(farmer.barangay)}</td><td>${farmer.farmSize} ha</td><td>${escapeHtml(farmer.crops.join(', '))}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-state">No matching farmers.</td></tr>'}</tbody></table>`;
}

function renderProgramCatalog() {
  return card(`<div class="card-heading"><div><div class="section-kicker">PROGRAM ADMINISTRATION</div><h3>Subsidy catalog</h3></div><button class="btn btn-forest" data-create-program>+ Create program</button></div><div class="table-responsive mt-3"><table class="table align-middle"><thead><tr><th>Program</th><th>Assistance</th><th>Slots</th><th>Deadline</th><th>Status</th><th>Action</th></tr></thead><tbody>${programs.map((program) => { const used = applications.filter((item) => item.programId === program.id && item.status !== 'Rejected').length; return `<tr><td><strong>${escapeHtml(program.name)}</strong><small class="d-block text-secondary">${escapeHtml(program.crops.join(', '))} · ${escapeHtml(program.barangays.join(', '))}</small></td><td>${escapeHtml(program.item)} · ${program.quantity} ${escapeHtml(program.unit)}</td><td>${used} / ${program.slots}</td><td>${program.deadline}</td><td>${statusBadge(program.active ? 'Active' : 'Archived')}</td><td><button class="btn btn-sm btn-outline-secondary" data-toggle-program="${program.id}">${program.active ? 'Archive' : 'Activate'}</button></td></tr>`; }).join('')}</tbody></table></div>`);
}

function renderOfficerApplications() {
  return card(`<div class="section-kicker">APPLICATION PORTAL</div><h3>Subsidy applications</h3><div class="table-responsive mt-3"><table class="table align-middle"><thead><tr><th>Reference</th><th>Farmer</th><th>Program</th><th>Submitted</th><th>Status</th><th>Action</th></tr></thead><tbody>${[...applications].reverse().map((item) => `<tr><td>${item.code ? `<span class="reference-code">${escapeHtml(item.code)}</span>` : 'Pending'}</td><td>${escapeHtml(farmers.find((farmer) => farmer.id === item.farmerId)?.name)}</td><td>${escapeHtml(getProgram(item.programId)?.name)}</td><td>${item.date}</td><td>${statusBadge(item.status)}</td><td>${item.status === 'Pending' ? `<button class="btn btn-sm btn-forest" data-review="${item.id}">Review</button>` : item.status === 'Approved' ? `<button class="btn btn-sm btn-primary" data-release="${item.id}">Record release</button>` : item.status === 'Rejected' ? escapeHtml(item.reason || '—') : `Released ${item.releaseDate ?? ''}`}</td></tr>`).join('') || '<tr><td colspan="6" class="empty-state">No applications yet.</td></tr>'}</tbody></table></div>`);
}

function renderInventory() {
  return `<div class="row g-4"><div class="col-lg-7">${card(`<div class="card-heading"><div><div class="section-kicker">STOCK BALANCES</div><h3>Subsidy stock inventory</h3></div><button class="btn btn-forest" data-stock-form>+ Record receipt</button></div><div class="table-responsive mt-3"><table class="table align-middle"><thead><tr><th>Item</th><th>On hand</th><th>Threshold</th><th>Level</th><th></th></tr></thead><tbody>${stock.map((item) => `<tr><td><strong>${escapeHtml(item.item)}</strong><small class="d-block text-secondary">${escapeHtml(item.unit)}</small></td><td>${item.quantity} ${escapeHtml(item.unit)}</td><td>${item.threshold}</td><td>${item.quantity <= item.threshold ? statusBadge('Low') : statusBadge('OK')}</td><td><button class="btn btn-sm btn-outline-secondary" data-adjust-stock="${item.id}">Adjust</button></td></tr>`).join('')}</tbody></table></div><p class="small muted mb-0">Stock is deducted automatically when an approved application is recorded as released.</p>`)}</div>
    <div class="col-lg-5">${card(`<div class="section-kicker">AUDIT TRAIL</div><h3>Stock movement history</h3><div class="movement-list">${[...movements].reverse().map((movement) => `<div class="movement-row"><div><strong>${escapeHtml(movement.item)}</strong><small>${movement.date} · ${escapeHtml(movement.type)} · ${escapeHtml(movement.reference)}</small></div><span class="${movement.quantity < 0 ? 'quantity-negative' : 'quantity-positive'}">${movement.quantity > 0 ? '+' : ''}${movement.quantity} ${escapeHtml(movement.unit)}</span></div>`).join('') || '<p class="empty-state">No stock movements recorded.</p>'}</div>`)}</div></div>`;
}

function renderReports() {
  const released = applications.filter((item) => item.status === 'Released');
  const rows = released.map((item) => ({ application: item, farmer: farmers.find((farmer) => farmer.id === item.farmerId)!, program: getProgram(item.programId)! }));
  const grouped = new Map<string, { program: string; barangay: string; crop: string; farmers: number; quantity: number; unit: string }>();
  rows.forEach(({ farmer, program }) => { const crop = farmer.crops[0] ?? '—'; const key = `${program.id}|${farmer.barangay}|${crop}`; const group = grouped.get(key) ?? { program: program.name, barangay: farmer.barangay, crop, farmers: 0, quantity: 0, unit: program.unit }; group.farmers += 1; group.quantity += program.quantity; grouped.set(key, group); });
  return card(`<div class="card-heading"><div><div class="section-kicker">DISTRIBUTION SUMMARY</div><h3>Released subsidy report</h3><p class="muted mb-0">Totals by program, barangay, and crop type.</p></div><button class="btn btn-outline-forest" data-print>Print / Save PDF</button></div><div class="report-filters"><div><label class="form-label">Barangay</label><select id="reportBarangay" class="form-select"><option value="">All barangays</option>${barangays.map((value) => `<option>${escapeHtml(value)}</option>`).join('')}</select></div><div><label class="form-label">Subsidy program</label><select id="reportProgram" class="form-select"><option value="">All programs</option>${programs.map((value) => `<option value="${value.id}">${escapeHtml(value.name)}</option>`).join('')}</select></div><button class="btn btn-forest align-self-end" data-generate-report>Generate report</button></div><div id="reportResults" class="table-responsive mt-4">${reportTable([...grouped.values()])}</div><div class="small muted mt-3">Showing ${released.length} released application${released.length === 1 ? '' : 's'} in this demonstration dataset.</div>`);
}

function reportTable(groups: { program: string; barangay: string; crop: string; farmers: number; quantity: number; unit: string }[]) {
  return `<table class="table align-middle"><thead><tr><th>Program</th><th>Barangay</th><th>Crop type</th><th>Farmers served</th><th>Items released</th></tr></thead><tbody>${groups.map((group) => `<tr><td>${escapeHtml(group.program)}</td><td>${escapeHtml(group.barangay)}</td><td>${escapeHtml(group.crop)}</td><td>${group.farmers}</td><td>${group.quantity} ${escapeHtml(group.unit)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-state">No released subsidies match these filters.</td></tr>'}</tbody></table>`;
}

function eligibility(application: Application) {
  const program = getProgram(application.programId)!;
  const farmer = farmers.find((item) => item.id === application.farmerId)!;
  const duplicate = applications.some((item) => item.id !== application.id && item.farmerId === farmer.id && item.programId === program.id && ['Approved', 'Released'].includes(item.status));
  const barangay = program.barangays.includes(farmer.barangay);
  const crop = farmer.crops.some((value) => program.crops.includes(value));
  const farm = farmer.farmSize >= program.minFarm && farmer.farmSize <= program.maxFarm;
  return { barangay, crop, farm, duplicate, pass: barangay && crop && farm && !duplicate };
}

function showToast(message: string, kind = 'success') {
  const host = document.querySelector<HTMLDivElement>('#toastHost');
  if (host) host.innerHTML = `<div class="toast-message ${kind}">${escapeHtml(message)}</div>`;
  window.setTimeout(() => { if (host) host.innerHTML = ''; }, 2800);
}

function setModal(content: string) {
  const target = document.querySelector<HTMLDivElement>('#modalContent');
  if (target) target.innerHTML = content;
  const modal = document.querySelector<HTMLElement>('#actionModal');
  if (modal) Modal.getOrCreateInstance(modal).show();
}

function closeModal() {
  const modal = document.querySelector<HTMLElement>('#actionModal');
  if (modal) Modal.getOrCreateInstance(modal).hide();
}

function healthResponse(event: Event) {
  const detail = (event as CustomEvent).detail;
  const indicator = document.querySelector<HTMLSpanElement>('#apiStatus');
  if (!indicator) return;
  if (detail?.successful) {
    try { const response = JSON.parse(detail.xhr.responseText) as { status: string; database: string }; indicator.innerHTML = `<span class="pulse ${response.database === 'configured' ? 'online' : 'demo'}"></span> API ${response.status} · ${response.database === 'configured' ? 'database configured' : 'demo mode'}`; }
    catch { indicator.innerHTML = '<span class="pulse offline"></span> API unavailable'; }
  } else indicator.innerHTML = '<span class="pulse offline"></span> API unavailable';
}

function onSubmit(event: SubmitEvent) {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  if (form.id === 'loginForm') {
    const role = (document.querySelector<HTMLSelectElement>('#loginRole')?.value ?? 'farmer') as Role;
    const username = String(data.get('username') ?? document.querySelector<HTMLInputElement>('#loginUsername')?.value ?? '').trim().toLowerCase();
    const password = String(document.querySelector<HTMLInputElement>('#loginPassword')?.value ?? '');
    if (role === 'officer' && username === 'officer1' && password === 'officer123') signedIn = { role, name: 'Agriculture Officer' };
    else {
      const farmer = farmers.find((item) => item.username.toLowerCase() === username && item.password === password);
      if (role === 'farmer' && farmer) signedIn = { role, farmerId: farmer.id, name: farmer.name };
    }
    if (!signedIn) { document.querySelector('#loginMessage')!.innerHTML = '<div class="alert alert-danger py-2 mb-0">Invalid username, password, or role.</div>'; return; }
    activeFarmerTab = 'home'; activeOfficerTab = 'home'; render(); showToast('Signed in successfully'); return;
  }
  if (form.id === 'registerForm') {
    const username = (document.querySelector<HTMLInputElement>('#regUsername')?.value ?? '').trim();
    if (farmers.some((farmer) => farmer.username.toLowerCase() === username.toLowerCase())) { document.querySelector('#registerMessage')!.innerHTML = '<div class="alert alert-danger py-2 mb-0">That username is already registered.</div>'; return; }
    const farmer: Farmer = { id: `f-${Date.now()}`, name: String(data.get('name') ?? document.querySelector<HTMLInputElement>('#regName')?.value).trim(), username, password: String(document.querySelector<HTMLInputElement>('#regPassword')?.value ?? ''), contact: String(document.querySelector<HTMLInputElement>('#regContact')?.value ?? '').trim(), barangay: document.querySelector<HTMLSelectElement>('#regBarangay')!.value, farmSize: Number(document.querySelector<HTMLInputElement>('#regFarm')?.value ?? 0), crops: (document.querySelector<HTMLInputElement>('#regCrops')?.value ?? '').split(',').map((item) => item.trim()).filter(Boolean) };
    farmers.push(farmer); document.querySelector('#registerMessage')!.innerHTML = '<div class="alert alert-success py-2 mb-0">Account created for this demo. Sign in with your new credentials.</div>'; form.reset(); showToast('Farmer profile registered'); return;
  }
  if (form.id === 'profileForm') {
    const farmer = currentFarmer(); if (!farmer) return;
    farmer.name = String(data.get('name') ?? '').trim(); farmer.contact = String(data.get('contact') ?? '').trim(); farmer.barangay = document.querySelector<HTMLSelectElement>('#profileBarangay')!.value; farmer.farmSize = Number(data.get('farmSize')); farmer.crops = String(data.get('crops') ?? '').split(',').map((item) => item.trim()).filter(Boolean); signedIn!.name = farmer.name; render(); showToast('Farmer profile updated');
  }
}

function openApply(programId: string) {
  const farmer = currentFarmer(); const program = getProgram(programId);
  if (!farmer || !program) return;
  if (applications.some((item) => item.farmerId === farmer.id && item.programId === programId && item.status !== 'Rejected')) return showToast('You already have an application for this program.', 'warning');
  const used = applications.filter((item) => item.programId === programId && item.status !== 'Rejected').length;
  if (used >= program.slots) return showToast('This program has no remaining slots.', 'warning');
  setModal(`<div class="modal-header"><div><div class="section-kicker">SUBSIDY APPLICATION</div><h3 class="modal-title">Apply: ${escapeHtml(program.name)}</h3></div><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body"><p class="muted">Your saved farmer profile will be used for eligibility review.</p><div class="confirmation-summary"><div><span>Farmer</span><strong>${escapeHtml(farmer.name)}</strong></div><div><span>Barangay</span><strong>${escapeHtml(farmer.barangay)}</strong></div><div><span>Farm profile</span><strong>${escapeHtml(farmer.crops.join(', '))} · ${farmer.farmSize} ha</strong></div></div><p class="small muted mt-3">Your application will start as Pending. An officer will make the final eligibility decision.</p></div><div class="modal-footer"><button class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-forest" data-submit-application="${programId}">Confirm application</button></div>`);
}

function submitApplication(programId: string) {
  const farmer = currentFarmer(); if (!farmer) return;
  const sequence = String(1000 + nextApplication).padStart(5, '0');
  applications.push({ id: `a-${nextApplication}`, code: `ASMS-2026-${sequence}`, farmerId: farmer.id, programId, date: today(), status: 'Pending', reason: '' });
  nextApplication += 1; closeModal(); render(); showToast('Application submitted');
}

function reviewApplication(id: string) {
  const application = applications.find((item) => item.id === id); if (!application) return;
  const farmer = farmers.find((item) => item.id === application.farmerId)!; const program = getProgram(application.programId)!; const check = eligibility(application);
  const checks = [['Barangay', `${farmer.barangay} ${check.barangay ? 'is covered' : 'is not covered'}`, check.barangay], ['Crop type', `${farmer.crops.join(', ')} ${check.crop ? 'matches' : 'does not match'} program rules`, check.crop], ['Farm size', `${farmer.farmSize} ha · requirement ${program.minFarm}–${program.maxFarm} ha`, check.farm], ['Duplicate allocation', check.duplicate ? 'Prior approved or released application found' : 'No prior approved or released application', !check.duplicate]];
  setModal(`<div class="modal-header"><div><div class="section-kicker">OFFICER REVIEW</div><h3 class="modal-title">${escapeHtml(program.name)}</h3></div><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body"><p><strong>${escapeHtml(farmer.name)}</strong> · ${escapeHtml(farmer.barangay)}</p>${checks.map(([title, text, pass]) => `<div class="check-row"><span class="check-icon ${pass ? 'pass' : 'fail'}">${pass ? '✓' : '!'}</span><div><strong>${title}</strong><small>${escapeHtml(text)}</small></div></div>`).join('')}<label for="decisionReason" class="form-label mt-3">Remarks / rejection reason</label><textarea id="decisionReason" class="form-control" rows="2" placeholder="Required when rejecting"></textarea>${!check.pass ? '<div class="alert alert-warning mt-3 mb-0">One or more checks need attention. The officer remains responsible for the final decision.</div>' : ''}</div><div class="modal-footer"><button class="btn btn-outline-danger" data-decision="Rejected" data-application="${id}">Reject</button><button class="btn btn-forest" data-decision="Approved" data-application="${id}">Approve</button></div>`);
}

function decideApplication(id: string, status: 'Approved' | 'Rejected') {
  const item = applications.find((application) => application.id === id); if (!item) return;
  const reason = document.querySelector<HTMLTextAreaElement>('#decisionReason')?.value.trim() ?? '';
  if (status === 'Rejected' && !reason) return showToast('Add a reason before rejecting.', 'warning');
  if (status === 'Approved' && eligibility(item).duplicate) return showToast('A prior approved/released application exists.', 'warning');
  item.status = status; item.reason = reason; if (status === 'Approved') item.code = `ASMS-2026-${String(1000 + nextApplication++).padStart(5, '0')}`;
  closeModal(); render(); showToast(`Application ${status.toLowerCase()}`);
}

function recordRelease(id: string) {
  const item = applications.find((application) => application.id === id); if (!item || item.status !== 'Approved') return;
  const program = getProgram(item.programId)!; const itemStock = stock.find((entry) => entry.item.toLowerCase() === program.item.toLowerCase());
  if (!itemStock) return showToast(`No stock item exists for ${program.item}.`, 'warning');
  if (itemStock.quantity < program.quantity) return showToast('Insufficient stock for this release.', 'warning');
  const farmer = farmers.find((entry) => entry.id === item.farmerId)!;
  setModal(`<div class="modal-header"><div><div class="section-kicker">IN-PERSON DISTRIBUTION</div><h3 class="modal-title">Confirm subsidy release</h3></div><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body"><p>Confirm the farmer's identity and reference code in person before recording the hand-off.</p><div class="confirmation-summary"><div><span>Farmer</span><strong>${escapeHtml(farmer.name)}</strong></div><div><span>Reference code</span><strong>${escapeHtml(item.code)}</strong></div><div><span>Subsidy item</span><strong>${escapeHtml(program.item)} · ${program.quantity} ${escapeHtml(program.unit)}</strong></div><div><span>Remaining after release</span><strong>${itemStock.quantity - program.quantity} ${escapeHtml(itemStock.unit)}</strong></div></div></div><div class="modal-footer"><button class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-forest" data-confirm-release="${id}">Record release</button></div>`);
}

function confirmRelease(id: string) {
  const item = applications.find((application) => application.id === id); if (!item || item.status !== 'Approved') return;
  const program = getProgram(item.programId)!; const itemStock = stock.find((entry) => entry.item.toLowerCase() === program.item.toLowerCase());
  if (!itemStock || itemStock.quantity < program.quantity) return showToast('Stock changed; release could not be recorded.', 'warning');
  itemStock.quantity -= program.quantity; item.status = 'Released'; item.releaseDate = today();
  movements.push({ date: today(), item: itemStock.item, unit: itemStock.unit, type: 'Release', quantity: -program.quantity, reference: item.code });
  closeModal(); render(); showToast('Release recorded and stock deducted');
}

function openProgramForm() {
  setModal(`<div class="modal-header"><div><div class="section-kicker">SUBSIDY CATALOG</div><h3 class="modal-title">Create subsidy program</h3></div><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><form id="programForm"><div class="modal-body"><div class="row g-3"><div class="col-12"><label class="form-label">Program name</label><input class="form-control" name="name" required></div><div class="col-md-8"><label class="form-label">Subsidy item</label><input class="form-control" name="item" required></div><div class="col-md-4"><label class="form-label">Unit</label><input class="form-control" name="unit" value="bag" required></div><div class="col-md-4"><label class="form-label">Quantity per farmer</label><input class="form-control" name="quantity" type="number" min="1" value="1" required></div><div class="col-md-4"><label class="form-label">Slots</label><input class="form-control" name="slots" type="number" min="1" value="20" required></div><div class="col-md-4"><label class="form-label">Deadline</label><input class="form-control" name="deadline" type="date" required></div><div class="col-md-6"><label class="form-label">Covered barangays (comma-separated)</label><input class="form-control" name="barangays" value="${barangays[0]}" required></div><div class="col-md-6"><label class="form-label">Qualified crops (comma-separated)</label><input class="form-control" name="crops" placeholder="Rice, Corn" required></div><div class="col-md-6"><label class="form-label">Minimum farm size (ha)</label><input class="form-control" name="minFarm" type="number" min="0" step="0.1" value="0"></div><div class="col-md-6"><label class="form-label">Maximum farm size (ha)</label><input class="form-control" name="maxFarm" type="number" min="0" step="0.1" value="99"></div></div></div><div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-forest">Save program</button></div></form>`);
}

function saveProgram(form: HTMLFormElement) {
  const data = new FormData(form); const item = String(data.get('item')).trim(); const unit = String(data.get('unit')).trim();
  const program: Program = { id: `p-${nextProgram++}`, name: String(data.get('name')).trim(), item, unit, quantity: Number(data.get('quantity')), slots: Number(data.get('slots')), deadline: String(data.get('deadline')), barangays: String(data.get('barangays')).split(',').map((value) => value.trim()).filter(Boolean), crops: String(data.get('crops')).split(',').map((value) => value.trim()).filter(Boolean), minFarm: Number(data.get('minFarm')), maxFarm: Number(data.get('maxFarm')), active: true };
  if (program.minFarm > program.maxFarm) return showToast('Minimum farm size must not exceed maximum.', 'warning');
  programs.push(program); if (!stock.some((entry) => entry.item.toLowerCase() === item.toLowerCase())) stock.push({ id: `s-${stock.length + 1}`, item, unit, quantity: 0, threshold: 10 });
  closeModal(); render(); showToast('Subsidy program created');
}

function openStockForm(stockId?: string) {
  const item = stock.find((entry) => entry.id === stockId);
  setModal(`<div class="modal-header"><div><div class="section-kicker">STOCK INVENTORY</div><h3 class="modal-title">${item ? 'Record stock adjustment' : 'Record incoming stock'}</h3></div><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><form id="stockForm" data-stock-id="${item?.id ?? ''}"><div class="modal-body"><div class="row g-3">${item ? `<div class="col-12"><label class="form-label">Item</label><input class="form-control" value="${escapeHtml(item.item)}" disabled></div>` : `<div class="col-12"><label class="form-label">Item name</label><input class="form-control" name="item" required></div><div class="col-md-6"><label class="form-label">Unit</label><input class="form-control" name="unit" value="bag" required></div>`}<div class="col-md-6"><label class="form-label">${item ? 'Quantity change (+ / −)' : 'Quantity received'}</label><input class="form-control" name="quantity" type="number" ${item ? '' : 'min="0"'} value="0" required></div><div class="col-md-6"><label class="form-label">Low-stock threshold</label><input class="form-control" name="threshold" type="number" min="0" value="${item?.threshold ?? 10}" required></div></div></div><div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-forest">Save inventory</button></div></form>`);
}

function saveStock(form: HTMLFormElement) {
  const data = new FormData(form); const stockId = form.dataset.stockId; const change = Number(data.get('quantity')); const threshold = Number(data.get('threshold'));
  let item = stock.find((entry) => entry.id === stockId);
  if (item) { if (item.quantity + change < 0) return showToast('Stock cannot be adjusted below zero.', 'warning'); item.quantity += change; item.threshold = threshold; }
  else { const name = String(data.get('item')).trim(); const unit = String(data.get('unit')).trim(); if (!name) return; item = stock.find((entry) => entry.item.toLowerCase() === name.toLowerCase()); if (item) { item.quantity += change; item.threshold = threshold; } else { item = { id: `s-${stock.length + 1}`, item: name, unit, quantity: change, threshold }; stock.push(item); } }
  if (change !== 0 && item) movements.push({ date: today(), item: item.item, unit: item.unit, type: change > 0 ? 'Receipt' : 'Adjustment', quantity: change, reference: change > 0 ? 'Stock receipt' : 'Manual adjustment' });
  closeModal(); render(); showToast('Inventory updated');
}

function generateReport() {
  const barangay = document.querySelector<HTMLSelectElement>('#reportBarangay')?.value ?? '';
  const programId = document.querySelector<HTMLSelectElement>('#reportProgram')?.value ?? '';
  const totals = new Map<string, { program: string; barangay: string; crop: string; farmers: number; quantity: number; unit: string }>();
  applications.filter((item) => item.status === 'Released' && (!programId || item.programId === programId)).forEach((item) => {
    const farmer = farmers.find((entry) => entry.id === item.farmerId)!; const program = getProgram(item.programId)!; if (barangay && farmer.barangay !== barangay) return;
    const crop = farmer.crops[0] ?? '—'; const key = `${program.id}|${farmer.barangay}|${crop}`; const current = totals.get(key) ?? { program: program.name, barangay: farmer.barangay, crop, farmers: 0, quantity: 0, unit: program.unit }; current.farmers += 1; current.quantity += program.quantity; totals.set(key, current);
  });
  const target = document.querySelector<HTMLDivElement>('#reportResults'); if (target) target.innerHTML = reportTable([...totals.values()]);
}

app.addEventListener('submit', (event) => {
  const target = event.target as HTMLFormElement;
  if (target.id === 'loginForm' || target.id === 'registerForm' || target.id === 'profileForm') onSubmit(event as SubmitEvent);
  else if (target.id === 'programForm') { event.preventDefault(); saveProgram(target); }
  else if (target.id === 'stockForm') { event.preventDefault(); saveStock(target); }
});

app.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action], [data-tab], [data-apply], [data-review], [data-decision], [data-release], [data-submit-application], [data-confirm-release], [data-create-program], [data-toggle-program], [data-stock-form], [data-adjust-stock], [data-generate-report], [data-print]');
  if (!target) return;
  if (target.dataset.action === 'logout') { signedIn = null; render(); return; }
  if (target.dataset.tab) { if (target.dataset.tabKind === 'farmer') activeFarmerTab = target.dataset.tab; else activeOfficerTab = target.dataset.tab; render(); return; }
  if (target.dataset.apply) return openApply(target.dataset.apply);
  if (target.dataset.review) return reviewApplication(target.dataset.review);
  if (target.dataset.decision && target.dataset.application) return decideApplication(target.dataset.application, target.dataset.decision as 'Approved' | 'Rejected');
  if (target.dataset.release) return recordRelease(target.dataset.release);
  if (target.dataset.submitApplication) return submitApplication(target.dataset.submitApplication);
  if (target.dataset.confirmRelease) return confirmRelease(target.dataset.confirmRelease);
  if (target.hasAttribute('data-create-program')) return openProgramForm();
  if (target.dataset.toggleProgram) { const program = getProgram(target.dataset.toggleProgram); if (program) program.active = !program.active; render(); return showToast(`Program ${program?.active ? 'activated' : 'archived'}`); }
  if (target.hasAttribute('data-stock-form')) return openStockForm();
  if (target.dataset.adjustStock) return openStockForm(target.dataset.adjustStock);
  if (target.hasAttribute('data-generate-report')) return generateReport();
  if (target.hasAttribute('data-print')) window.print();
});

app.addEventListener('input', (event) => {
  const target = event.target as HTMLInputElement;
  if (target.id === 'farmerSearch') { const table = document.querySelector<HTMLDivElement>('#farmerTable'); if (table) table.innerHTML = farmerRows(target.value); }
});

// The API health indicator is an HTMX request; feature data remains demo-only until API routes are connected.
render();
