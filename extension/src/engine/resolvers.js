// Profile values for the extension's extra questions; everything else is
// answered by the website's resolvers (backend/services/browser/profileResolvers.js).
const base = require('../../../backend/services/browser/profileResolvers');

const text = (value, missing) =>
  value === null || value === undefined || String(value).trim() === '' ? { value: null, valueKind: 'text', missing } : { value: String(value).trim(), valueKind: 'text', optionKind: 'generic' };

const DATE_CONTROLS = ['date', 'date-text', 'month'];

function graduation(ed, ctx) {
  const iso = ed.graduationDate ? (String(ed.graduationDate).length === 7 ? `${ed.graduationDate}-01` : String(ed.graduationDate)) : null;
  if (DATE_CONTROLS.includes(ctx.controlType)) {
    return iso ? { value: iso, valueKind: 'date' } : { value: null, valueKind: 'date', missing: 'Graduation month is not in your profile' };
  }
  return text(iso ? iso.slice(0, 4) : null, 'Graduation year is not in your profile');
}

function resolve(key, profile, ctx = {}) {
  const p = profile || {};
  const personal = p.personal || {};
  const contact = p.contact || {};
  const address = p.address || {};
  const ed = p.education || {};
  switch (key) {
    case 'fullLegalName': {
      const r = base.resolve(key, profile, ctx);
      if (r.value) return r;
      const joined = [personal.firstName, personal.middleName, personal.lastName].filter(Boolean).join(' ');
      return joined ? text(joined) : r;
    }
    case 'preferredName':
      return text(personal.preferredName || personal.firstName, 'First name is missing from your profile');
    case 'githubUrl':
      return text(contact.githubUrl, 'No GitHub URL in your profile');
    case 'addressLine1':
      return text(address.line1, 'Address is missing from your profile');
    case 'addressLine2':
      return text(address.line2, 'No second address line in your profile');
    case 'currentLocation': {
      const parts = [address.city, address.state, address.country].filter(Boolean);
      return text(parts.join(', '), 'City is missing from your profile');
    }
    case 'college':
      return text(ed.college, 'College is missing from your profile');
    case 'degree':
      return text(ed.degree, 'Degree is missing from your profile');
    case 'fieldOfStudy':
      return text(ed.branch, 'Branch / major is missing from your profile');
    case 'cgpa':
      return text(ed.cgpa, 'CGPA is missing from your profile');
    case 'graduationYear':
      return graduation(ed, ctx);
    case 'class12Score':
      return text(ed.class12, 'Class 12 score is missing from your profile');
    case 'class10Score':
      return text(ed.class10, 'Class 10 score is missing from your profile');
    case 'skills':
      return text((p.skills || []).join(', '), 'No skills in your profile');
    default:
      return base.resolve(key, profile, ctx);
  }
}

module.exports = { ...base, resolve };
