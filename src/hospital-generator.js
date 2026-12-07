/* Hospital Level 5 (Tertiary Referral & Teaching Hospital) Code Generation Engine.
 * Generates standards-compliant, responsive, multi-page healthcare website codebases
 * complete with Trauma/Emergency, ICU/NICU, Surgery Theatres, Diagnostics/Imaging (MRI/CT),
 * Outpatient Specialist Clinics, Inpatient Bed Status Tracker, Doctors Directory, and Patient Portal.
 */

export const LEVEL_5_DEFAULTS = {
  hospitalName: 'Spencer Metropolitan Level 5 Teaching & Referral Hospital',
  tagline: 'Tertiary Clinical Excellence, Trauma Resuscitation & Medical Research',
  location: 'Metropolitan Medical District, Suite 100',
  phoneEmergency: '+1 (800) 555-9999',
  phoneGeneral: '+1 (800) 555-0123',
  email: 'info@spencer-level5-hospital.org',
  bedsCount: 750,
  icuBedsCount: 65,
  theatresCount: 18,
  traumaLevel: 'Level 1 Comprehensive Trauma Center',
  accreditation: 'JCI Accredited & ISO 15189 Certified Diagnostic Labs',
  themeColor: '#0284c7', // Cyan/Sky Blue clinical tone
  accentColor: '#0f766e', // Medical Teal
  emergencyColor: '#dc2626',
};

export const LEVEL_5_DEPARTMENTS = [
  {
    id: 'trauma',
    name: '24/7 Level 1 Trauma & Emergency Resuscitation',
    icon: '🚑',
    lead: 'Dr. Marcus Vance, MD, FACS',
    description: 'Equipped with dedicated heliport reception, rapid-infusion resus bays, emergency CT, and dedicated emergent vascular/neuro trauma suites.',
    capabilities: ['Triage Cat 1-5', 'Helipad Direct Arrival', 'Rapid Response Shock Bays', 'Emergency Thoracotomy'],
  },
  {
    id: 'icu',
    name: 'Critical Care & Specialized ICUs (MICU / SICU / NICU)',
    icon: '🫀',
    lead: 'Prof. Elena Rostova, MD, FCCM',
    description: 'Multidisciplinary intensive care offering invasive hemodynamic monitoring, ECMO (extracorporeal membrane oxygenation), and continuous renal replacement therapy.',
    capabilities: ['Adult ECMO Program', 'Level III NICU Incubators', 'Continuous Dialysis CRRT', 'Neuro-Intensive Care'],
  },
  {
    id: 'surgery',
    name: 'Robotic & Complex Surgical Suites',
    icon: '🔬',
    lead: 'Dr. Arthur Sterling, FRCS',
    description: '18 state-of-the-art laminar flow digital operating suites featuring Da Vinci robotic surgical systems and intraoperative neuro-navigation.',
    capabilities: ['Da Vinci Xi Robotic Surgery', 'Cardiothoracic Bypass', 'Complex Neuro-Oncology', 'Organ Transplant Units'],
  },
  {
    id: 'imaging',
    name: 'Advanced Diagnostic Imaging & Nuclear Medicine',
    icon: '🩻',
    lead: 'Dr. Sarah Chen, MD, FACR',
    description: 'Fully digital high-field 3T MRI, 512-slice Spectral Dual-Energy CT, PET-CT oncology imaging, and interventional fluoroscopy suites.',
    capabilities: ['3.0 Tesla High-Field MRI', '512-Slice Dual-Source CT', 'Digital PET-CT Scanner', 'Cath Lab Biplane Angiography'],
  },
  {
    id: 'oncology',
    name: 'Comprehensive Cancer Center & Radiotherapy',
    icon: '🎗️',
    lead: 'Dr. Tariq Al-Mansoor, MD, FACP',
    description: 'Linear accelerators with stereotactic body radiation therapy (SBRT), clinical trials registry, and patient-centered chemotherapy infusion pavilion.',
    capabilities: ['Varian TrueBeam LINAC', 'Immunotherapy Infusions', 'Tumor Board Multi-Disciplinary', 'Bone Marrow Biopsy'],
  },
  {
    id: 'telemedicine',
    name: 'Regional Tele-Consultation & Specialist Referrals',
    icon: '🌐',
    lead: 'Dr. Rachel Kim, MD, MS',
    description: 'Tertiary referral network linking Level 3/4 satellite facilities, remote ICUs, and peripheral clinics for subspecialist emergency tele-strokes and case conferences.',
    capabilities: ['Telestroke Emergency Direct', 'Remote ICU Telemetry', 'Subspecialty Second Opinions', 'Inter-Hospital Transfers'],
  },
];

export const SAMPLE_SPECIALISTS = [
  { name: 'Prof. Arthur Sterling', title: 'Chief of Cardiothoracic & Transplant Surgery', qualifications: 'MD, PhD, FRCS, FACS', room: 'Suite 401A', days: 'Mon, Wed, Fri' },
  { name: 'Prof. Elena Rostova', title: 'Director of Critical Care & ECMO Services', qualifications: 'MD, FCCM, Board Certified Intensivist', room: 'ICU Pavilion 3', days: 'Mon–Sat' },
  { name: 'Dr. Marcus Vance', title: 'Director of Trauma Resuscitation & Emergency Medicine', qualifications: 'MD, FACS, FAAEM', room: 'Trauma Bay Alpha', days: '24/7 Rotating' },
  { name: 'Dr. Sarah Chen', title: 'Chair of Interventional Neuroradiology', qualifications: 'MD, FACR, DABR', room: 'Imaging Tower B', days: 'Tue, Thu, Sat' },
];

/**
 * Generates the complete website codebase based on user parameters
 * @param {object} options
 * @returns {object} Object containing files with filename as key and source code as value
 */
export function generateHospitalWebsite(customOptions = {}) {
  const config = { ...LEVEL_5_DEFAULTS, ...customOptions };

  const html = generateIndexHtml(config);
  const css = generateStylesCss(config);
  const js = generateMainJs(config);
  const portalHtml = generatePortalHtml(config);
  const apiSpec = generateFhirSpecJson(config);
  const readme = generateReadmeMd(config);

  return {
    'index.html': html,
    'portal.html': portalHtml,
    'styles.css': css,
    'app.js': js,
    'fhir-sample.json': apiSpec,
    'README.md': readme,
    meta: {
      generatedAt: new Date().toISOString(),
      hospitalName: config.hospitalName,
      level: 5,
      filesCount: 6,
    },
  };
}

function generateIndexHtml(c) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(c.hospitalName)} — Tertiary Referral Level 5 Center</title>
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🏥</text></svg>">
  <link rel="stylesheet" href="styles.css">
</head>
<body>

  <!-- Top Emergency Triage Hotline Bar -->
  <aside class="emergency-bar">
    <div class="wrap bar-inner">
      <div class="alert-tag">
        <span class="pulsing-dot"></span>
        <strong>24/7 LEVEL 1 TRAUMA & DISASTER DISPATCH:</strong> 
        <a href="tel:${escapeHtml(c.phoneEmergency)}" class="em-phone">${escapeHtml(c.phoneEmergency)}</a>
      </div>
      <div class="bar-right">
        <span>Helipad: <strong>ACTIVE (LZ-ALPHA)</strong></span>
        <span>•</span>
        <span>${escapeHtml(c.accreditation)}</span>
      </div>
    </div>
  </aside>

  <!-- Main Navigation Bar -->
  <header class="main-header">
    <div class="wrap nav-wrap">
      <a href="index.html" class="hospital-brand">
        <div class="brand-crest">🏥</div>
        <div class="brand-titles">
          <h1>${escapeHtml(c.hospitalName)}</h1>
          <p>${escapeHtml(c.tagline)}</p>
        </div>
      </a>
      <nav class="nav-links">
        <a href="#departments">Departments</a>
        <a href="#specialists">Specialists</a>
        <a href="#bed-status">Real-time Bed Capacity</a>
        <a href="#referrals">Physician Referrals</a>
        <a href="portal.html" class="btn btn-portal">Patient & Staff Portal →</a>
      </nav>
    </div>
  </header>

  <!-- Hero Section -->
  <section class="hero-section">
    <div class="wrap hero-content">
      <div class="hero-badge">TERTIARY SPECIALIST & ACADEMIC MEDICAL CENTER</div>
      <h2>World-Class Critical Care, Surgical Innovation & Multi-Organ Trauma Response</h2>
      <p>Providing quaternary level intervention, advanced robotic surgery, adult & pediatric ECMO, and round-the-clock diagnostic subspecialties for regional patient transfers.</p>
      
      <div class="hero-actions">
        <a href="tel:${escapeHtml(c.phoneEmergency)}" class="btn btn-danger">🚨 Emergency Admission Call</a>
        <a href="#appointment-modal" id="btn-open-booking" class="btn btn-primary">Book Specialist Consultation</a>
        <a href="#referrals" class="btn btn-secondary">Transfer / Refer a Patient</a>
      </div>

      <!-- Quick Metrics Ribbon -->
      <div class="metrics-ribbon">
        <div class="metric-col">
          <span class="val">${c.bedsCount}+</span>
          <span class="lbl">Inpatient Operational Beds</span>
        </div>
        <div class="metric-col">
          <span class="val">${c.icuBedsCount}</span>
          <span class="lbl">Intensive Care Units (ICU)</span>
        </div>
        <div class="metric-col">
          <span class="val">${c.theatresCount}</span>
          <span class="lbl">Laminar Digital Theatres</span>
        </div>
        <div class="metric-col">
          <span class="val">24/7/365</span>
          <span class="lbl">CT, 3T MRI & Cath Lab Ready</span>
        </div>
      </div>
    </div>
  </section>

  <!-- Live Inpatient Capacity & Bed Board -->
  <section id="bed-status" class="section bg-alt">
    <div class="wrap">
      <div class="section-hd">
        <span class="sub">LIVE CLINICAL TELEMETRY</span>
        <h3>Regional Inpatient & Critical Care Bed Capacity</h3>
        <p>Real-time hospital capacity monitoring for regional ambulances, EMS dispatchers, and satellite referral hospitals.</p>
      </div>

      <div class="bed-board-grid">
        <div class="bed-card" id="card-trauma">
          <div class="bed-hd">
            <h4>Trauma Resuscitation Bays</h4>
            <span class="status-pill status-ready">Immediate Acceptance</span>
          </div>
          <div class="bed-numbers">
            <span class="avail" id="num-trauma-avail">4</span> <span class="total">/ 8 Bays Free</span>
          </div>
          <div class="progress-bar"><div class="fill" style="width: 50%;"></div></div>
        </div>

        <div class="bed-card" id="card-icu">
          <div class="bed-hd">
            <h4>Adult MICU / SICU Critical Care</h4>
            <span class="status-pill status-limited">Limited Capacity</span>
          </div>
          <div class="bed-numbers">
            <span class="avail" id="num-icu-avail">9</span> <span class="total">/ ${c.icuBedsCount} Beds Free</span>
          </div>
          <div class="progress-bar"><div class="fill" style="width: 86%;"></div></div>
        </div>

        <div class="bed-card" id="card-theatres">
          <div class="bed-hd">
            <h4>Emergency Surgery Theatres</h4>
            <span class="status-pill status-ready">2 Emergent On-Call</span>
          </div>
          <div class="bed-numbers">
            <span class="avail" id="num-or-avail">5</span> <span class="total">/ ${c.theatresCount} Suites Available</span>
          </div>
          <div class="progress-bar"><div class="fill" style="width: 72%;"></div></div>
        </div>
      </div>
    </div>
  </section>

  <!-- Specialized Level 5 Departments -->
  <section id="departments" class="section">
    <div class="wrap">
      <div class="section-hd">
        <span class="sub">CLINICAL EXCELLENCE</span>
        <h3>Specialized Centers of Excellence</h3>
        <p>Tertiary departments staffed with full multidisciplinary consultant faculties, clinical nurse specialists, and medical fellows.</p>
      </div>

      <div class="dept-grid">
        ${LEVEL_5_DEPARTMENTS.map(d => `
          <div class="dept-card">
            <div class="dept-icon">${d.icon}</div>
            <h4>${escapeHtml(d.name)}</h4>
            <div class="dept-lead">Clinical Lead: <strong>${escapeHtml(d.lead)}</strong></div>
            <p>${escapeHtml(d.description)}</p>
            <div class="dept-caps">
              ${d.capabilities.map(cap => `<span class="cap-pill">✓ ${escapeHtml(cap)}</span>`).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  </section>

  <!-- Specialist Consultant Faculty -->
  <section id="specialists" class="section bg-alt">
    <div class="wrap">
      <div class="section-hd">
        <span class="sub">ACADEMIC & CLINICAL LEADERSHIP</span>
        <h3>Department Chairs & Senior Consultants</h3>
        <p>Internationally recognized specialists leading patient rounds, clinical research, and complex interventions.</p>
      </div>

      <div class="specialist-grid">
        ${SAMPLE_SPECIALISTS.map(s => `
          <div class="specialist-card">
            <div class="spec-avatar">👨‍⚕️</div>
            <div class="spec-info">
              <h4>${escapeHtml(s.name)}</h4>
              <p class="spec-title">${escapeHtml(s.title)}</p>
              <div class="spec-quals">${escapeHtml(s.qualifications)}</div>
              <div class="spec-clinic">Clinic: <strong>${escapeHtml(s.room)}</strong> (${escapeHtml(s.days)})</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  </section>

  <!-- Inter-Facility Patient Transfer & Referrals -->
  <section id="referrals" class="section">
    <div class="wrap referral-box">
      <div class="referral-text">
        <span class="sub">PHYSICIAN & SATELLITE REFERRAL LINE</span>
        <h3>Urgent Medical Evacuation & Inter-Hospital Transfers</h3>
        <p>Our Transfer Coordinator Center operates 24/7 with direct access to on-call intensivists, interventional cardiologists, and acute surgical services.</p>
        <ul class="check-list">
          <li>Direct Bed-to-Bed critical care air or ground paramedic transport</li>
          <li>Instant electronic PACS diagnostic image upload & Telestroke triage</li>
          <li>FHIR R4 / HL7 electronic health record interoperability protocol</li>
        </ul>
      </div>
      <div class="referral-cta">
        <div class="cta-inner">
          <h4>Transfer Coordinator Desk</h4>
          <div class="phone-big">${escapeHtml(c.phoneEmergency)}</div>
          <p>Priority line reserved for medical practitioners & EMS dispatchers.</p>
          <button class="btn btn-primary" id="btn-fast-transfer">Initiate Online Patient Transfer Form</button>
        </div>
      </div>
    </div>
  </section>

  <!-- Footer -->
  <footer class="main-footer">
    <div class="wrap footer-grid">
      <div class="foot-col">
        <h4>${escapeHtml(c.hospitalName)}</h4>
        <p>${escapeHtml(c.tagline)}</p>
        <p class="foot-addr">📍 ${escapeHtml(c.location)}</p>
        <p class="foot-tel">📞 General Enquiries: ${escapeHtml(c.phoneGeneral)}</p>
        <p class="foot-email">✉️ ${escapeHtml(c.email)}</p>
      </div>

      <div class="foot-col">
        <h5>Emergency Services</h5>
        <ul>
          <li><a href="#trauma">Level 1 Trauma Resuscitation</a></li>
          <li><a href="#trauma">Acute Cardiac Catheterization</a></li>
          <li><a href="#trauma">Stroke Comprehensive Center</a></li>
          <li><a href="#trauma">Burns & Plastic Reconstruction</a></li>
        </ul>
      </div>

      <div class="foot-col">
        <h5>Healthcare Providers</h5>
        <ul>
          <li><a href="#referrals">Inter-Hospital Transfer</a></li>
          <li><a href="portal.html">PACS Diagnostic Viewer</a></li>
          <li><a href="portal.html">Staff Clinical Roster</a></li>
          <li><a href="portal.html">FHIR R4 API Endpoints</a></li>
        </ul>
      </div>

      <div class="foot-col">
        <h5>Accreditations</h5>
        <div class="badges-wrap">
          <div class="badge-accred">🏆 ${escapeHtml(c.accreditation)}</div>
          <div class="badge-accred">🚁 Certified Level 1 Trauma Heliport</div>
          <div class="badge-accred">🔒 HIPAA & GDPR Medical Data Safeguard</div>
        </div>
      </div>
    </div>

    <div class="footer-bottom wrap">
      <div>&copy; ${new Date().getFullYear()} ${escapeHtml(c.hospitalName)}. All Rights Reserved.</div>
      <div class="sub-links">
        <a href="#">Patient Rights Charter</a> • 
        <a href="#">Clinical Governance</a> • 
        <a href="#">Privacy & Health Records</a>
      </div>
    </div>
  </footer>

  <!-- Appointment Booking Modal -->
  <div id="booking-modal" class="modal-overlay hidden">
    <div class="modal">
      <div class="modal-header">
        <h3>📅 Schedule Specialist Outpatient Clinic Consultation</h3>
        <button class="modal-close" id="btn-close-modal">&times;</button>
      </div>
      <form id="booking-form">
        <div class="modal-body">
          <div class="form-row">
            <div class="form-group">
              <label>Patient Full Name *</label>
              <input type="text" id="pat-name" required placeholder="e.g. John Doe">
            </div>
            <div class="form-group">
              <label>Date of Birth *</label>
              <input type="date" id="pat-dob" required>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>Contact Phone Number *</label>
              <input type="tel" id="pat-phone" required placeholder="+1 (555) 000-0000">
            </div>
            <div class="form-group">
              <label>Email Address</label>
              <input type="email" id="pat-email" placeholder="patient@example.com">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>Target Specialist Department *</label>
              <select id="pat-dept" required>
                ${LEVEL_5_DEPARTMENTS.map(d => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Preferred Appointment Date</label>
              <input type="date" id="pat-date" required>
            </div>
          </div>

          <div class="form-group">
            <label>Referring Doctor / Medical Condition Summary</label>
            <textarea id="pat-notes" placeholder="Please mention referral letter, existing scans, or primary symptoms..."></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">Confirm & Register Booking</button>
        </div>
      </form>
    </div>
  </div>

  <div id="toast-note" class="toast hidden"></div>

  <script src="app.js"></script>
</body>
</html>`;
}

function generatePortalHtml(c) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Clinical Staff & Patient Portal — ${escapeHtml(c.hospitalName)}</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>

  <header class="main-header">
    <div class="wrap nav-wrap">
      <a href="index.html" class="hospital-brand">
        <div class="brand-crest">🏥</div>
        <div class="brand-titles">
          <h1>${escapeHtml(c.hospitalName)}</h1>
          <p>Electronic Health Record (EHR) & Clinical Decision Portal</p>
        </div>
      </a>
      <nav class="nav-links">
        <a href="index.html">← Public Hospital Site</a>
        <span class="portal-badge">🔒 FHIR R4 Connected</span>
      </nav>
    </div>
  </header>

  <main class="wrap section">
    <div class="portal-layout">
      <!-- Sidebar Navigation -->
      <aside class="portal-sidebar">
        <div class="user-chip">
          <div class="user-avatar">👨‍⚕️</div>
          <div>
            <strong>Dr. Marcus Vance</strong>
            <small>Consultant Trauma Lead</small>
          </div>
        </div>
        <nav class="side-menu">
          <a class="active" href="#triage">🚨 Emergency Triage Queue</a>
          <a href="#beds">🛏️ Live Ward Bed Map</a>
          <a href="#pacs">🩻 PACS Diagnostic Imaging</a>
          <a href="#theatres">🔬 Surgery Theatres Schedule</a>
          <a href="#telemedicine">🌐 Tele-ICU Referrals</a>
        </nav>
      </aside>

      <!-- Main Portal Workspace -->
      <section class="portal-content">
        <div class="portal-header">
          <h3>Emergency Trauma & Resuscitation Board</h3>
          <span class="badge-accred">LIVE REAL-TIME FEED</span>
        </div>

        <div class="triage-table-wrap">
          <table class="triage-table">
            <thead>
              <tr>
                <th>Patient ID</th>
                <th>Age/Gender</th>
                <th>Triage Category</th>
                <th>Chief Complaint</th>
                <th>Arrival Bay</th>
                <th>Attending Consultant</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>#TR-8941</strong></td>
                <td>42 / Male</td>
                <td><span class="triage-tag cat-1">CAT 1 — RESUS</span></td>
                <td>Major Motor Collision, Polytrauma, Hemorrhagic Shock</td>
                <td>Resus Bay 1</td>
                <td>Dr. M. Vance</td>
                <td><span class="status-pill status-limited">In OR Theatre 2</span></td>
              </tr>
              <tr>
                <td><strong>#TR-8942</strong></td>
                <td>68 / Female</td>
                <td><span class="triage-tag cat-2">CAT 2 — EMERGENT</span></td>
                <td>Acute ST-Elevation Myocardial Infarction (STEMI)</td>
                <td>Cath Lab A</td>
                <td>Prof. A. Sterling</td>
                <td><span class="status-pill status-ready">PCI Underway</span></td>
              </tr>
              <tr>
                <td><strong>#TR-8943</strong></td>
                <td>29 / Male</td>
                <td><span class="triage-tag cat-2">CAT 2 — EMERGENT</span></td>
                <td>Acute Intracranial Hemorrhage, GCS 9</td>
                <td>CT Bay 2</td>
                <td>Dr. S. Chen</td>
                <td><span class="status-pill status-ready">Prep for ICU</span></td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Diagnostic Scans Snapshot -->
        <div class="pacs-preview-box">
          <h4>PACS Rapid Imaging Worklist (3T MRI / Dual-Source CT)</h4>
          <p>Zero-footprint diagnostic DICOM web viewer configured for remote radiologist readouts.</p>
          <div class="pacs-grid">
            <div class="pacs-card">
              <div class="pacs-placeholder">🧠 Cranial CTA 3D Volume</div>
              <div class="pacs-details">
                <strong>Patient #TR-8943</strong> — 0.5mm Angiography Slice
                <small>Reported by Dr. S. Chen (Stat)</small>
              </div>
            </div>
            <div class="pacs-card">
              <div class="pacs-placeholder">🫀 Coronary CT Angiography</div>
              <div class="pacs-details">
                <strong>Patient #TR-8942</strong> — LAD 95% Occlusion Flag
                <small>Transferred to Cath Lab</small>
              </div>
            </div>
          </div>
        </div>

      </section>
    </div>
  </main>

</body>
</html>`;
}

function generateStylesCss(c) {
  return `/* Level 5 Tertiary Hospital Stylesheet */
:root {
  --primary: ${c.themeColor};
  --primary-dark: #0369a1;
  --secondary: ${c.accentColor};
  --danger: ${c.emergencyColor};
  --bg-dark: #0f172a;
  --bg-light: #f8fafc;
  --bg-alt: #f1f5f9;
  --text-main: #1e293b;
  --text-muted: #64748b;
  --card-border: #e2e8f0;
  --radius: 10px;
  --shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
}

* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}

body {
  background-color: #ffffff;
  color: var(--text-main);
  line-height: 1.6;
}

.wrap {
  max-width: 1240px;
  margin: 0 auto;
  padding: 0 1.5rem;
}

/* Emergency Top Bar */
.emergency-bar {
  background: #111827;
  color: #fff;
  font-size: 0.85rem;
  padding: 0.5rem 0;
  border-bottom: 2px solid var(--danger);
}

.bar-inner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.alert-tag {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.pulsing-dot {
  width: 10px;
  height: 10px;
  background-color: var(--danger);
  border-radius: 50%;
  display: inline-block;
  box-shadow: 0 0 10px var(--danger);
  animation: pulse 1.2s infinite;
}

@keyframes pulse {
  0% { transform: scale(0.9); opacity: 0.8; }
  50% { transform: scale(1.3); opacity: 1; }
  100% { transform: scale(0.9); opacity: 0.8; }
}

.em-phone {
  color: #ef4444;
  font-weight: 800;
  text-decoration: none;
  font-size: 0.95rem;
  letter-spacing: 0.05em;
}

.bar-right {
  display: flex;
  gap: 0.75rem;
  color: #94a3b8;
  font-size: 0.8rem;
}

/* Header & Nav */
.main-header {
  background: #ffffff;
  border-bottom: 1px solid var(--card-border);
  position: sticky;
  top: 0;
  z-index: 50;
  box-shadow: 0 2px 10px rgba(0,0,0,0.04);
}

.nav-wrap {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 1rem;
  padding-bottom: 1rem;
}

.hospital-brand {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  text-decoration: none;
  color: inherit;
}

.brand-crest {
  font-size: 2rem;
  background: #e0f2fe;
  width: 52px;
  height: 52px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.brand-titles h1 {
  font-size: 1.15rem;
  color: var(--bg-dark);
  font-weight: 800;
}

.brand-titles p {
  font-size: 0.75rem;
  color: var(--text-muted);
}

.nav-links {
  display: flex;
  gap: 1.25rem;
  align-items: center;
}

.nav-links a {
  text-decoration: none;
  color: var(--text-main);
  font-weight: 600;
  font-size: 0.9rem;
  transition: color 0.2s;
}

.nav-links a:hover {
  color: var(--primary);
}

/* Buttons */
.btn {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.65rem 1.25rem;
  border-radius: 6px;
  font-weight: 600;
  font-size: 0.9rem;
  text-decoration: none;
  cursor: pointer;
  border: 1px solid transparent;
  transition: all 0.2s;
}

.btn-primary { background: var(--primary); color: #fff; }
.btn-primary:hover { background: var(--primary-dark); }

.btn-danger { background: var(--danger); color: #fff; font-weight: 700; }
.btn-danger:hover { background: #b91c1c; }

.btn-secondary { background: #fff; border-color: #cbd5e1; color: var(--text-main); }
.btn-secondary:hover { background: #f8fafc; border-color: #94a3b8; }

.btn-portal { background: #0f172a; color: #fff; }
.btn-portal:hover { background: #1e293b; }

/* Hero Section */
.hero-section {
  background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
  color: #fff;
  padding: 4.5rem 0 3.5rem 0;
  position: relative;
}

.hero-content {
  max-width: 900px;
}

.hero-badge {
  display: inline-block;
  background: rgba(2, 132, 199, 0.2);
  color: #38bdf8;
  border: 1px solid rgba(56, 189, 248, 0.4);
  padding: 0.35rem 0.85rem;
  border-radius: 30px;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  margin-bottom: 1.25rem;
}

.hero-section h2 {
  font-size: 2.6rem;
  line-height: 1.2;
  margin-bottom: 1.25rem;
  font-weight: 800;
}

.hero-section p {
  font-size: 1.1rem;
  color: #cbd5e1;
  margin-bottom: 2rem;
  max-width: 800px;
}

.hero-actions {
  display: flex;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 3rem;
}

/* Metrics Ribbon */
.metrics-ribbon {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 1.5rem;
  background: rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  padding: 1.5rem;
  border-radius: var(--radius);
}

.metric-col .val {
  display: block;
  font-size: 1.8rem;
  font-weight: 800;
  color: #38bdf8;
}

.metric-col .lbl {
  font-size: 0.85rem;
  color: #94a3b8;
}

/* Sections */
.section {
  padding: 4rem 0;
}

.bg-alt {
  background-color: var(--bg-alt);
}

.section-hd {
  text-align: center;
  max-width: 700px;
  margin: 0 auto 3rem auto;
}

.section-hd .sub {
  font-size: 0.8rem;
  color: var(--primary);
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  display: block;
  margin-bottom: 0.5rem;
}

.section-hd h3 {
  font-size: 2rem;
  font-weight: 800;
  color: var(--bg-dark);
  margin-bottom: 0.75rem;
}

.section-hd p {
  color: var(--text-muted);
}

/* Bed Status Board */
.bed-board-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 1.5rem;
}

.bed-card {
  background: #fff;
  border: 1px solid var(--card-border);
  border-radius: var(--radius);
  padding: 1.5rem;
  box-shadow: var(--shadow);
}

.bed-hd {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
}

.bed-hd h4 {
  font-size: 1rem;
  font-weight: 700;
}

.status-pill {
  font-size: 0.75rem;
  font-weight: 700;
  padding: 0.25rem 0.65rem;
  border-radius: 20px;
}

.status-ready {
  background: #dcfce7;
  color: #166534;
}

.status-limited {
  background: #fef3c7;
  color: #92400e;
}

.bed-numbers {
  font-size: 1.8rem;
  font-weight: 800;
  margin-bottom: 0.75rem;
}

.bed-numbers .avail {
  color: var(--primary);
}

.bed-numbers .total {
  font-size: 0.95rem;
  color: var(--text-muted);
  font-weight: 500;
}

.progress-bar {
  background: #e2e8f0;
  height: 8px;
  border-radius: 4px;
  overflow: hidden;
}

.progress-bar .fill {
  background: var(--primary);
  height: 100%;
}

/* Department Cards */
.dept-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
  gap: 1.5rem;
}

.dept-card {
  background: #fff;
  border: 1px solid var(--card-border);
  border-radius: var(--radius);
  padding: 1.75rem;
  box-shadow: var(--shadow);
  transition: transform 0.2s;
}

.dept-card:hover {
  transform: translateY(-3px);
}

.dept-icon {
  font-size: 2.2rem;
  margin-bottom: 1rem;
}

.dept-card h4 {
  font-size: 1.2rem;
  font-weight: 700;
  margin-bottom: 0.5rem;
}

.dept-lead {
  font-size: 0.85rem;
  color: var(--primary);
  margin-bottom: 0.75rem;
}

.dept-card p {
  font-size: 0.9rem;
  color: var(--text-muted);
  margin-bottom: 1.25rem;
}

.dept-caps {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.cap-pill {
  font-size: 0.75rem;
  background: #f1f5f9;
  color: #334155;
  padding: 0.2rem 0.5rem;
  border-radius: 4px;
  font-weight: 600;
}

/* Specialists Grid */
.specialist-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(270px, 1fr));
  gap: 1.5rem;
}

.specialist-card {
  background: #fff;
  border: 1px solid var(--card-border);
  border-radius: var(--radius);
  padding: 1.5rem;
  display: flex;
  gap: 1rem;
  box-shadow: var(--shadow);
}

.spec-avatar {
  font-size: 2.5rem;
  background: #f0fdf4;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.spec-info h4 {
  font-size: 1.05rem;
  font-weight: 700;
}

.spec-title {
  font-size: 0.85rem;
  color: var(--primary);
  font-weight: 600;
}

.spec-quals {
  font-size: 0.75rem;
  color: var(--text-muted);
  margin-bottom: 0.5rem;
}

.spec-clinic {
  font-size: 0.8rem;
  color: #334155;
}

/* Referral Box */
.referral-box {
  background: #0f172a;
  color: #fff;
  border-radius: var(--radius);
  padding: 3rem;
  display: grid;
  grid-template-columns: 3fr 2fr;
  gap: 2rem;
  align-items: center;
}

.referral-text .sub {
  color: #38bdf8;
  font-weight: 700;
  font-size: 0.8rem;
  letter-spacing: 0.1em;
}

.referral-text h3 {
  font-size: 2rem;
  margin: 0.5rem 0 1rem 0;
}

.referral-text p {
  color: #cbd5e1;
  margin-bottom: 1.5rem;
}

.check-list {
  list-style: none;
}

.check-list li {
  margin-bottom: 0.5rem;
  font-size: 0.95rem;
  color: #e2e8f0;
}

.referral-cta {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  padding: 2rem;
  border-radius: var(--radius);
  text-align: center;
}

.referral-cta h4 {
  font-size: 1.1rem;
  margin-bottom: 0.5rem;
}

.phone-big {
  font-size: 1.8rem;
  font-weight: 800;
  color: #ef4444;
  margin-bottom: 0.5rem;
}

.referral-cta p {
  font-size: 0.85rem;
  color: #94a3b8;
  margin-bottom: 1.25rem;
}

/* Footer */
.main-footer {
  background: #0b1120;
  color: #cbd5e1;
  padding: 4rem 0 2rem 0;
  font-size: 0.9rem;
}

.footer-grid {
  display: grid;
  grid-template-columns: 2fr 1fr 1fr 1.5fr;
  gap: 2.5rem;
  margin-bottom: 3rem;
}

.foot-col h4 {
  color: #fff;
  font-size: 1.15rem;
  margin-bottom: 0.5rem;
}

.foot-col h5 {
  color: #fff;
  font-size: 0.95rem;
  margin-bottom: 1rem;
}

.foot-col ul {
  list-style: none;
}

.foot-col ul li {
  margin-bottom: 0.5rem;
}

.foot-col ul a {
  color: #94a3b8;
  text-decoration: none;
}

.foot-col ul a:hover {
  color: #fff;
}

.foot-addr, .foot-tel, .foot-email {
  margin-top: 0.5rem;
  color: #94a3b8;
  font-size: 0.85rem;
}

.badges-wrap {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.badge-accred {
  background: rgba(255, 255, 255, 0.08);
  padding: 0.4rem 0.8rem;
  border-radius: 6px;
  font-size: 0.8rem;
  color: #38bdf8;
}

.footer-bottom {
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  padding-top: 2rem;
  display: flex;
  justify-content: space-between;
  font-size: 0.8rem;
  color: #64748b;
  flex-wrap: wrap;
  gap: 1rem;
}

.sub-links a {
  color: #64748b;
  text-decoration: none;
}

/* Modal */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
  padding: 1rem;
}

.modal {
  background: #fff;
  border-radius: var(--radius);
  width: 100%;
  max-width: 600px;
  box-shadow: 0 10px 40px rgba(0,0,0,0.5);
  overflow: hidden;
}

.modal-header {
  padding: 1.25rem;
  border-bottom: 1px solid var(--card-border);
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.modal-close {
  background: transparent;
  border: none;
  font-size: 1.5rem;
  cursor: pointer;
}

.modal-body {
  padding: 1.5rem;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  margin-bottom: 1rem;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin-bottom: 1rem;
}

.form-group label {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-main);
}

.form-group input, .form-group select, .form-group textarea {
  padding: 0.6rem 0.8rem;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  font-size: 0.9rem;
}

.modal-footer {
  padding: 1rem 1.5rem;
  background: var(--bg-alt);
  display: flex;
  justify-content: flex-end;
  gap: 0.75rem;
}

.toast {
  position: fixed;
  bottom: 2rem;
  right: 2rem;
  background: #0f172a;
  color: #fff;
  padding: 0.9rem 1.5rem;
  border-radius: 8px;
  box-shadow: 0 4px 20px rgba(0,0,0,0.3);
  font-size: 0.9rem;
  z-index: 150;
  border-left: 4px solid #10b981;
}

/* Portal specific styles */
.portal-layout {
  display: grid;
  grid-template-columns: 240px 1fr;
  gap: 2rem;
}

.portal-sidebar {
  background: #f8fafc;
  border: 1px solid var(--card-border);
  border-radius: var(--radius);
  padding: 1.25rem;
}

.user-chip {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1.5rem;
}

.side-menu a {
  display: block;
  padding: 0.6rem 0.8rem;
  color: var(--text-main);
  text-decoration: none;
  font-weight: 500;
  border-radius: 6px;
  margin-bottom: 0.35rem;
}

.side-menu a.active, .side-menu a:hover {
  background: #e0f2fe;
  color: var(--primary);
}

.triage-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
  margin-top: 1rem;
}

.triage-table th, .triage-table td {
  padding: 0.75rem 1rem;
  text-align: left;
  border-bottom: 1px solid var(--card-border);
}

.triage-tag {
  display: inline-block;
  padding: 0.2rem 0.6rem;
  border-radius: 4px;
  font-size: 0.75rem;
  font-weight: 800;
}

.triage-tag.cat-1 { background: #fee2e2; color: #b91c1c; }
.triage-tag.cat-2 { background: #ffedd5; color: #c2410c; }

.pacs-preview-box {
  margin-top: 2rem;
  background: #f8fafc;
  border: 1px solid var(--card-border);
  border-radius: var(--radius);
  padding: 1.5rem;
}

.pacs-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  margin-top: 1rem;
}

.pacs-card {
  background: #fff;
  border: 1px solid var(--card-border);
  border-radius: 6px;
  overflow: hidden;
}

.pacs-placeholder {
  background: #0f172a;
  color: #38bdf8;
  height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
}

.pacs-details {
  padding: 0.75rem;
  font-size: 0.8rem;
}

.hidden { display: none !important; }

@media (max-width: 900px) {
  .referral-box { grid-template-columns: 1fr; }
  .footer-grid { grid-template-columns: 1fr 1fr; }
  .portal-layout { grid-template-columns: 1fr; }
}
`;
}

function generateMainJs(c) {
  return `/* Level 5 Hospital Client Controller & Live Telemetry Simulator */
document.addEventListener('DOMContentLoaded', () => {
  // Modal handlers
  const btnBooking = document.getElementById('btn-open-booking');
  const btnFastTransfer = document.getElementById('btn-fast-transfer');
  const modal = document.getElementById('booking-modal');
  const btnClose = document.getElementById('btn-close-modal');
  const btnCancel = document.getElementById('btn-cancel-modal');
  const form = document.getElementById('booking-form');
  const toast = document.getElementById('toast-note');

  function showToast(msg) {
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 4000);
  }

  function openModal() {
    if (modal) modal.classList.remove('hidden');
  }

  function closeModal() {
    if (modal) modal.classList.add('hidden');
  }

  if (btnBooking) btnBooking.addEventListener('click', (e) => { e.preventDefault(); openModal(); });
  if (btnFastTransfer) btnFastTransfer.addEventListener('click', (e) => { e.preventDefault(); openModal(); });
  if (btnClose) btnClose.addEventListener('click', closeModal);
  if (btnCancel) btnCancel.addEventListener('click', closeModal);

  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
  }

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const patName = document.getElementById('pat-name').value;
      const dept = document.getElementById('pat-dept').value;
      closeModal();
      showToast('✓ Registration confirmed for ' + patName + '. Medical records forwarded to ' + dept.toUpperCase() + ' team.');
      form.reset();
    });
  }

  // Simulated Live Bed Telemetry Fluctuation
  const traumaAvail = document.getElementById('num-trauma-avail');
  const icuAvail = document.getElementById('num-icu-avail');
  const orAvail = document.getElementById('num-or-avail');

  if (traumaAvail && icuAvail) {
    setInterval(() => {
      // Simulate minor admissions/discharges
      const dTrauma = Math.floor(Math.random() * 3) + 2; // 2-4
      const dIcu = Math.floor(Math.random() * 5) + 6;     // 6-10
      traumaAvail.textContent = dTrauma;
      icuAvail.textContent = dIcu;
    }, 12000);
  }
});`;
}

function generateFhirSpecJson(c) {
  const fhir = {
    resourceType: 'Bundle',
    type: 'collection',
    meta: {
      lastUpdated: new Date().toISOString(),
      profile: ['http://hl7.org/fhir/StructureDefinition/HospitalLevel5'],
    },
    entry: [
      {
        resource: {
          resourceType: 'Organization',
          id: 'hospital-main',
          name: c.hospitalName,
          type: [
            {
              coding: [
                {
                  system: 'http://terminology.hl7.org/CodeSystem/organization-type',
                  code: 'prov',
                  display: 'Healthcare Provider - Level 5 Tertiary Referral',
                },
              ],
            },
          ],
          telecom: [
            { system: 'phone', value: c.phoneEmergency, use: 'emergency' },
            { system: 'phone', value: c.phoneGeneral, use: 'work' },
            { system: 'email', value: c.email },
          ],
          address: [{ line: [c.location], use: 'work' }],
        },
      },
      {
        resource: {
          resourceType: 'Location',
          id: 'trauma-bay-alpha',
          name: 'Resuscitation Shock Bay Alpha',
          status: 'active',
          mode: 'instance',
          partOf: { reference: 'Organization/hospital-main' },
        },
      },
      {
        resource: {
          resourceType: 'HealthcareService',
          id: 'ecmo-critical-care',
          name: 'Extracorporeal Life Support & ECMO Unit',
          category: [{ text: 'Critical Care Level 5' }],
          providedBy: { reference: 'Organization/hospital-main' },
        },
      },
    ],
  };
  return JSON.stringify(fhir, null, 2);
}

function generateReadmeMd(c) {
  return `# ${c.hospitalName} — Level 5 Tertiary Healthcare Web System

Production-ready, responsive multi-page web platform engineered specifically for **Level 5 Tertiary Referral & Teaching Hospitals**.

## Architecture & Included Modules

- **Emergency & Level 1 Trauma Center**: 24/7 Heliport arrival coordination, rapid resuscitation bay tracking.
- **Critical Care Bed Status Engine**: Live telemetry counters for MICU, SICU, NICU, and laminar operating theatres.
- **Specialized Centers of Excellence**:
  - Robotic Surgery & Minimally Invasive Theatres (Da Vinci Xi)
  - Diagnostic Imaging & Nuclear Medicine (3.0T MRI, 512-slice Dual Energy CT, PET-CT)
  - Comprehensive Cancer & SBRT Radiotherapy Pavilion
  - Tele-ICU & Remote Regional Clinical Consultations
- **Clinical Staff & Patient Portal (\`portal.html\`)**:
  - Live Emergency Triage Queue (Category 1–5 triage tags)
  - PACS diagnostic DICOM viewer preview
- **Interoperability Standard**:
  - Built-in \`fhir-sample.json\` HL7 FHIR R4 standard bundle for EHR integrations.

## Deployment

Deploy this package statically to any cloud provider (AWS S3, Vercel, Netlify, Nginx, or Docker), or serve directly via Node.js.

Built with clean semantic HTML5, CSS3 variables, and vanilla JavaScript (zero external runtime dependencies).
`;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
