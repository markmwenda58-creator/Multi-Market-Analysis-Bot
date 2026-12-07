// Hospital Level 5 Website Generator Bot — Front-end Controller

let currentBundle = null;
let activeFilename = 'index.html';

const $ = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);

const previewFrame = $('#preview-frame');
const codeViewerWrap = $('#code-viewer-wrap');
const codeTabsList = $('#code-tabs-list');
const codeContent = $('#code-content');
const toastEl = $('#toast');

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  setTimeout(() => toastEl.classList.add('hidden'), 3500);
}

// Fetch API
async function generateWebsite() {
  const options = {
    hospitalName: $('#cfg-name').value.trim() || 'Metropolitan Level 5 Teaching Hospital',
    tagline: $('#cfg-tagline').value.trim(),
    phoneEmergency: $('#cfg-phone-em').value.trim(),
    phoneGeneral: $('#cfg-phone-gen').value.trim(),
    bedsCount: Number($('#cfg-beds').value) || 850,
    icuBedsCount: Number($('#cfg-icu').value) || 75,
    theatresCount: Number($('#cfg-or').value) || 20,
    traumaLevel: $('#cfg-trauma').value,
    themeColor: $('#cfg-theme').value,
    location: $('#cfg-location').value.trim(),
  };

  try {
    const res = await fetch('/api/hospital/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    });
    if (!res.ok) throw new Error('Generation failed');
    currentBundle = await res.json();
    renderLivePreview();
    renderCodeTabs();
    showToast('⚡ Hospital Level 5 Website Code Successfully Generated!');
  } catch (err) {
    showToast('⚠️ Error: ' + err.message);
  }
}

// Render IFrame Preview
function renderLivePreview() {
  if (!currentBundle || !currentBundle['index.html']) return;

  // Inlined complete preview with styles and script
  let html = currentBundle['index.html'];
  const css = currentBundle['styles.css'] || '';
  const js = currentBundle['app.js'] || '';

  // Inject CSS and JS directly for standalone iframe sandbox
  html = html.replace('<link rel="stylesheet" href="styles.css">', `<style>${css}</style>`);
  html = html.replace('<script src="app.js"></script>', `<script>${js}</script>`);

  const doc = previewFrame.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();
}

// Render Code Tabs
function renderCodeTabs() {
  if (!currentBundle) return;
  const files = Object.keys(currentBundle).filter(k => k !== 'meta');
  codeTabsList.innerHTML = files.map(filename => `
    <button class="code-tab-btn ${filename === activeFilename ? 'active' : ''}" data-file="${filename}">
      📄 ${filename}
    </button>
  `).join('');

  codeTabsList.querySelectorAll('.code-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      activeFilename = btn.dataset.file;
      renderCodeTabs();
      showActiveCode();
    });
  });

  showActiveCode();
}

function showActiveCode() {
  if (!currentBundle || !currentBundle[activeFilename]) return;
  codeContent.textContent = currentBundle[activeFilename];
}

// View switcher (Live Preview vs Code Viewer)
$$('.view-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.view-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const view = tab.dataset.view;

    if (view === 'preview') {
      previewFrame.classList.remove('hidden');
      codeViewerWrap.classList.add('hidden');
    } else {
      previewFrame.classList.add('hidden');
      codeViewerWrap.classList.remove('hidden');
      showActiveCode();
    }
  });
});

// Event Listeners
$('#btn-generate').addEventListener('click', generateWebsite);

$('#btn-copy-code').addEventListener('click', async () => {
  if (!currentBundle || !currentBundle[activeFilename]) return;
  await navigator.clipboard.writeText(currentBundle[activeFilename]);
  showToast(`✓ Copied ${activeFilename} to clipboard!`);
});

$('#btn-download-file').addEventListener('click', () => {
  if (!currentBundle || !currentBundle[activeFilename]) return;
  downloadTextFile(activeFilename, currentBundle[activeFilename]);
  showToast(`✓ Downloaded ${activeFilename}`);
});

$('#btn-export-all').addEventListener('click', () => {
  if (!currentBundle) return;
  const files = Object.keys(currentBundle).filter(k => k !== 'meta');
  for (const filename of files) {
    downloadTextFile(filename, currentBundle[filename]);
  }
  showToast(`✓ Exported all ${files.length} hospital files!`);
});

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Generate on initial page load
window.addEventListener('DOMContentLoaded', () => {
  generateWebsite();
});
