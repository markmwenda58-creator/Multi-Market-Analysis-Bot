import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateHospitalWebsite,
  LEVEL_5_DEFAULTS,
  LEVEL_5_DEPARTMENTS,
  SAMPLE_SPECIALISTS,
} from '../src/hospital-generator.js';

test('Level 5 defaults are defined and comprehensive', () => {
  assert.ok(LEVEL_5_DEFAULTS.hospitalName.includes('Level 5'));
  assert.ok(LEVEL_5_DEFAULTS.bedsCount >= 500);
  assert.ok(LEVEL_5_DEFAULTS.icuBedsCount >= 50);
  assert.ok(LEVEL_5_DEFAULTS.theatresCount >= 10);
  assert.equal(LEVEL_5_DEPARTMENTS.length, 6);
  assert.ok(SAMPLE_SPECIALISTS.length >= 4);
});

test('generateHospitalWebsite generates a complete multi-file website package', () => {
  const customHospital = 'Kingston Regional Level 5 Tertiary Hospital';
  const bundle = generateHospitalWebsite({
    hospitalName: customHospital,
    bedsCount: 920,
    icuBedsCount: 80,
    theatresCount: 22,
  });

  // Verify file keys
  const expectedFiles = ['index.html', 'portal.html', 'styles.css', 'app.js', 'fhir-sample.json', 'README.md', 'meta'];
  for (const file of expectedFiles) {
    assert.ok(bundle[file], `Missing expected file: ${file}`);
  }

  // Verify custom hospital name injected across files
  assert.ok(bundle['index.html'].includes(customHospital));
  assert.ok(bundle['portal.html'].includes(customHospital));
  assert.ok(bundle['README.md'].includes(customHospital));
  assert.ok(bundle['fhir-sample.json'].includes(customHospital));

  // Verify critical clinical modules are present in index.html
  assert.ok(bundle['index.html'].includes('24/7 LEVEL 1 TRAUMA'));
  assert.ok(bundle['index.html'].includes('Real-time Bed Capacity'));
  assert.ok(bundle['index.html'].includes('80 Beds Free')); // ICU check
  assert.ok(bundle['index.html'].includes('22 Suites Available')); // OR check
  assert.ok(bundle['index.html'].includes('Robotic &amp; Complex Surgical Suites') || bundle['index.html'].includes('Robotic & Complex Surgical Suites'));
  assert.ok(bundle['index.html'].includes('Inter-Facility Patient Transfer'));

  // Verify FHIR R4 schema validity
  const fhirParsed = JSON.parse(bundle['fhir-sample.json']);
  assert.equal(fhirParsed.resourceType, 'Bundle');
  assert.equal(fhirParsed.entry[0].resource.name, customHospital);

  // Meta check
  assert.equal(bundle.meta.level, 5);
  assert.equal(bundle.meta.filesCount, 6);
});

test('generateHospitalWebsite handles custom theme colors and emergency phone numbers', () => {
  const customPhone = '+1 (888) 999-HELP';
  const customTheme = '#059669';

  const bundle = generateHospitalWebsite({
    phoneEmergency: customPhone,
    themeColor: customTheme,
  });

  assert.ok(bundle['index.html'].includes(customPhone));
  assert.ok(bundle['styles.css'].includes(customTheme));
});
