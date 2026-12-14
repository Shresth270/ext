// Fictional test data only. Never real applicant details.
const zlib = require('zlib');

// A tiny but valid one-page PDF with some resume text.
function samplePdf() {
  const text = 'Asha Verma - Senior Software Engineer. Experience: Built payment APIs; Reduced latency by 40%. Skills: Node.js, MongoDB';
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  void zlib;
  return Buffer.from(pdf, 'latin1');
}

function uploadFile(name, buffer) {
  return { originalname: name, buffer, size: buffer.length, mimetype: 'application/pdf' };
}

// A complete experienced-professional profile (fictional).
const PROFILE = {
  personal: {
    salutation: 'Ms.',
    firstName: 'Asha',
    middleName: null,
    lastName: 'Verma',
    fullLegalName: 'Asha Verma',
    aadhaarName: 'Asha Verma',
    aadhaarNameConfirmed: true,
    dateOfBirth: '1992-03-14',
    gender: 'Female',
    nationality: 'Indian',
    maritalStatus: 'Single',
    restartingAfterCareerBreak: false,
  },
  contact: { phoneCountryCode: '+91', phone: '9000000001', alternatePhone: null },
  address: { country: 'India', state: 'Haryana', city: 'Gurugram', postalCode: '122001' },
  disability: { hasDisability: false },
  professional: {
    currentCompany: 'Example Tech Pvt Ltd',
    currentDesignation: 'Senior Software Engineer',
    currentDepartment: 'Engineering',
    currentIndustry: 'Information Technology',
    employmentStatus: 'SERVING_NOTICE',
    totalExperienceMonths: 74,
    relevantExperienceMonths: 60,
    employmentStartDate: '2021-01-04',
  },
  employmentHistory: [
    { company: 'Sample Systems Ltd', designation: 'Software Engineer', department: 'Product Engineering', industry: 'Information Technology', country: 'India', state: 'Karnataka', city: 'Bengaluru', startDate: '2018-07-02', endDate: '2020-12-31', currentlyWorking: false, skills: ['Java', 'SQL'] },
    { company: 'Example Tech Pvt Ltd', designation: 'Senior Software Engineer', department: 'Engineering', industry: 'Information Technology', country: 'India', state: 'Haryana', city: 'Gurugram', startDate: '2021-01-04', currentlyWorking: true, skills: ['Node.js', 'MongoDB', 'React'] },
  ],
  compensation: { currentFixedAnnual: 1800000, currentVariableAnnual: 200000, currentCtc: 2000000, expectedCtc: 2600000, otherBenefits: 'Health insurance' },
  notice: { servingNotice: true, noticePeriodDays: 60, noticeStartDate: '2026-11-15', lastWorkingDay: '2027-01-14', earliestJoiningDate: '2027-01-15' },
  preferences: { targetTitles: ['Senior Software Engineer'], willingToRelocate: true, workMode: 'HYBRID' },
  languages: [{ language: 'English', variant: 'Standard', speaking: 'Advanced', reading: 'Advanced', writing: 'Advanced' }],
  additional: { professionalAchievements: 'Led a payments platform migration', extracurricularAcademicProfessional: 'Tech talks at local meetups', hobbiesInterests: 'Running, chess' },
};

module.exports = { samplePdf, uploadFile, PROFILE };
