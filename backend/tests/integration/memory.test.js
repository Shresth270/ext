// Every answer the user gives is kept in the bot's memory — including
// "Leave blank" on known fields such as Middle Name — and used next time.
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { useTestDb, closeTestDb } = require('../helpers/db');
const { PROFILE } = require('../helpers/fixtures');
const { ApplicationField, LearnedAnswer } = require('../../models');
const memory = require('../../services/memory/learnedAnswerService');
const { mapField } = require('../../services/browser/fieldMapper');
const indigo = require('../../services/browser/adapters/indigoAdapter');

const userId = new mongoose.Types.ObjectId();
const app = { _id: new mongoose.Types.ObjectId(), user: userId, companyName: 'IndiGo' };
let n = 0;
const fieldDoc = (extra) =>
  ApplicationField.create({ application: app._id, user: userId, phase: 'APPLICATION', fieldId: `f${(n += 1)}`, section: 'Personal Information', sectionBase: 'Personal Information', controlType: 'text', required: false, status: 'OPTIONAL_NOT_FILLED', ...extra });
const ctx = (mem) => ({ phase: 'APPLICATION', adapter: indigo, accountEmail: 'asha.verma@example.com', sectionNotes: {}, memory: mem, companyName: 'IndiGo' });
const field = (label) => ({ fieldId: 'x', label, controlType: 'text', section: 'Personal Information', sectionBase: 'Personal Information', required: false, options: [], instance: 0 });

describe('memory keeps every answer', () => {
  before(() => useTestDb('it_memory'));
  after(() => closeTestDb());

  test('"Leave blank" on a known optional field is remembered and applied next time', async () => {
    await fieldDoc({ label: 'Middle Name', profileKey: 'middleName', skippedByUser: true });
    await fieldDoc({ label: 'Alternate Phone', profileKey: 'alternatePhone', status: 'FILLED', userProvided: true, value: '9000000002' });
    await fieldDoc({ label: 'Typed Signature', controlType: 'checkbox', isDeclaration: true, status: 'FILLED', userProvided: true, value: 'true' });
    await fieldDoc({ label: 'Choose Password', profileKey: 'password', controlType: 'password', status: 'FILLED', userProvided: true, value: 'x' });
    assert.equal(await memory.learnFromFields(app), 2);
    const saved = await LearnedAnswer.find({ user: userId }).lean();
    assert.deepEqual(saved.map((s) => s.label).sort(), ['Alternate Phone', 'Middle Name'], 'declarations and passwords are never kept');
    assert.equal(saved.find((s) => s.label === 'Middle Name').skip, true);

    // Next application: Middle Name left blank again, by itself; Alternate Phone filled.
    const mem = await memory.loadMemory(userId);
    const middle = mapField(field('Middle Name'), PROFILE, ctx(mem));
    assert.equal(middle.status, 'OPTIONAL_NOT_FILLED');
    assert.equal(middle.fromMemory, true);
    const profile = { ...PROFILE, contact: { ...PROFILE.contact, alternatePhone: null } };
    const alt = mapField(field('Alternate Contact Number'), profile, ctx(mem));
    assert.equal(alt.plan, 'FILL');
    assert.equal(alt.proposedValue, '9000000002');
  });

  test('changing your mind replaces the remembered answer', async () => {
    const f = await ApplicationField.findOne({ application: app._id, label: 'Middle Name' });
    f.skippedByUser = false;
    f.userProvided = true;
    f.status = 'FILLED';
    f.value = 'Kumar';
    f.remembered = false;
    await f.save();
    await memory.learnFromFields(app);
    const m = await LearnedAnswer.findOne({ user: userId, label: 'Middle Name' }).lean();
    assert.equal(m.skip, false);
    assert.equal(m.value, 'Kumar');
    assert.equal(await LearnedAnswer.countDocuments({ user: userId, label: 'Middle Name' }), 1);
  });
});
