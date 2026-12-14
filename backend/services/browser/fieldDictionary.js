// The vocabulary of the universal form engine: which normalised labels mean
// which profile value.
//
// Each entry:
//   key        canonical field key (resolved to a profile value in profileResolvers.js)
//   patterns   regexes tested against the NORMALISED label (see utils/normalize.js).
//              Anchored patterns (^...$) are strong matches, others weaker.
//   exclude    regexes that veto the entry (prevents "expected ctc" matching current ctc)
//   sections   the field must be inside a section whose name matches
//   notSections the field must NOT be inside such a section
//   types      allowed control types
//   phase      'REGISTRATION' | 'APPLICATION' | undefined (both)
//   group      repeatable group the field belongs to ('work', 'language', 'aircraft', 'cadet', 'relatives')
//
// Lessons from the requirements baked in here:
//   fixed pay != CTC, expected CTC != current CTC, total experience != relevant
//   experience, calling code != country of residence, legal name != display name.

const TEXT = ['text', 'textarea', 'email', 'tel', 'number', 'url', 'combobox', 'date-text', 'date', 'month'];
const CHOICE = ['select', 'radio', 'combobox', 'checkbox', 'multiselect', 'checkbox-group'];
const ANY_INPUT = [...new Set([...TEXT, ...CHOICE])];
const DATE = ['date', 'date-text', 'text', 'month'];
const NUM = ['number', 'text', 'tel'];

const S_RELATIVES = /relative|family member|related to|conflict of interest/;
const S_WORK = /work experience|employment|professional experience|work history|previous employ|career history/;
const S_LANG = /language/;
const S_AIRCRAFT = /aircraft|flying experience|flight experience/;
const S_CADET = /cadet|evaluation history/;
const S_DISABILITY = /disabilit|pwd|persons with/;
const S_REFERENCE = /reference|referee|emergency contact|nominee|guardian|parent|spouse/;
const S_DECLARATION = /agreement|declaration|statement|consent|signature/;

const DICTIONARY = [
  // ---------------------------------------------------------------- registration
  { key: 'emailConfirm', patterns: [/^(re ?type|re ?enter|confirm|repeat|verify) (your )?email( address)?$/, /email.*\b(again|confirm(ation)?)\b/, /^(re ?type|re ?enter|confirm|repeat) email/], types: ['email', 'text'] },
  { key: 'passwordConfirm', patterns: [/^(re ?type|re ?enter|confirm|repeat|verify) (your )?password$/, /password.*\b(again|confirm(ation)?)\b/, /^(re ?type|re ?enter|confirm|repeat) (new )?password/], types: ['password'] },
  { key: 'password', patterns: [/^(choose|create|new|enter|your)? ?(a )?password$/, /\bpassword\b/], exclude: [/confirm|re ?type|re ?enter|repeat|again|old|current/], types: ['password'] },
  { key: 'profileVisibility', patterns: [/make my profile visible/, /profile visib/, /^visibility$/, /who can see (my )?profile/], types: CHOICE, phase: 'REGISTRATION' },
  { key: 'jobAlertsOptIn', patterns: [/(receive|send|get).*(new )?(job|posting|vacanc).*(notification|alert|email)/, /^job alerts?$/, /notif(y|ications?) .*(new )?job/], types: ['checkbox', 'radio', 'select'] },
  { key: 'careerUpdatesOptIn', patterns: [/hear more about/, /(marketing|promotional|newsletter)/, /keep me (informed|updated)/, /career opportunit.*(email|updates|news)/], types: ['checkbox', 'radio', 'select'], exclude: [/terms|privacy/] },
  { key: 'termsAcceptance', patterns: [/terms (of use|and conditions|& conditions)/, /data privacy|privacy (statement|policy|notice)/, /^i (have read|agree|accept|consent)/, /\b(i agree|i accept)\b/], types: ['checkbox'], exclude: [/typed signature/] },

  // ---------------------------------------------------------------- identity
  { key: 'salutation', patterns: [/^(salutation|prefix|honorific)$/, /^title$/], types: CHOICE.concat(['text']), notSections: S_WORK },
  { key: 'firstName', patterns: [/^(first|given|fore) ?name$/, /^first name\b/, /^candidate first name$/], notSections: new RegExp(`${S_RELATIVES.source}|${S_REFERENCE.source}`), types: TEXT },
  { key: 'middleName', patterns: [/^middle name/], notSections: new RegExp(`${S_RELATIVES.source}|${S_REFERENCE.source}`), types: TEXT },
  { key: 'lastName', patterns: [/^(last|family|sur) ?name$/, /^last name\b/, /^surname$/], notSections: new RegExp(`${S_RELATIVES.source}|${S_REFERENCE.source}`), types: TEXT },
  { key: 'aadhaarName', patterns: [/(name )?(as per|as in|as on) aadhaar/, /aadhaar name/], types: TEXT, sensitive: true, confirm: true },
  { key: 'fullLegalName', patterns: [/^(full|legal|complete) (legal )?name$/, /^(candidate )?full name$/, /^name$/], exclude: [/aadhaar|company|relative|father|mother|spouse/], notSections: new RegExp(`${S_RELATIVES.source}|${S_REFERENCE.source}|${S_WORK.source}`), types: TEXT },
  { key: 'email', patterns: [/^(your |primary |personal )?email( address| id)?$/, /^email\b/, /\bemail address\b/], exclude: [/confirm|re ?type|re ?enter|repeat|alternate|secondary|again/], notSections: S_REFERENCE, types: ['email', 'text'] },
  { key: 'phoneCountryCode', patterns: [/^(country|isd|dial|dialing|dialling|calling|phone|mobile|telephone)( \/ region)? code$/, /^country code\b/, /\b(isd|dialling|dialing|calling) code\b/], exclude: [/postal|zip|alternate|secondary/], types: CHOICE.concat(['text', 'tel']) },
  { key: 'phone', patterns: [/^(primary )?(phone|mobile|contact|cell|telephone)( number)?$/, /^(primary )?(phone|mobile) number\b/, /^contact number$/], exclude: [/alternate|alternative|secondary|other|code|fax|emergency/], notSections: new RegExp(`${S_RELATIVES.source}|${S_REFERENCE.source}`), types: ['tel', 'text', 'number'] },
  { key: 'alternatePhone', patterns: [/(alternate|alternative|secondary|other) (phone|mobile|contact)/], exclude: [/code/], types: ['tel', 'text', 'number'] },
  { key: 'country', patterns: [/^country( of residence)?$/, /country of residence/, /^(current |residence |residential )country$/, /^country \/ region of residence$/], exclude: [/code|nationality|citizenship|birth/], notSections: new RegExp(`${S_WORK.source}|${S_RELATIVES.source}`), types: CHOICE.concat(['text']) },
  { key: 'state', patterns: [/^(state|province|region)$/, /^state( \/)? province$/, /^(current )?state\b/], notSections: new RegExp(`${S_WORK.source}|${S_RELATIVES.source}`), types: CHOICE.concat(['text']) },
  { key: 'city', patterns: [/^(city|town|current city|city \/ town)$/], notSections: new RegExp(`${S_WORK.source}|${S_RELATIVES.source}`), types: CHOICE.concat(['text']) },
  { key: 'postalCode', patterns: [/postal code/, /^pin$/], types: TEXT },
  { key: 'dateOfBirth', patterns: [/date of birth/, /^birth ?date$/, /^birthday$/], types: DATE, sensitive: true, confirm: true },
  { key: 'gender', patterns: [/^(gender|sex)$/, /^gender identity$/], types: CHOICE.concat(['text']), sensitive: true, confirm: true },
  { key: 'nationality', patterns: [/^nationality$/, /^citizenship$/], types: CHOICE.concat(['text']) },
  { key: 'maritalStatus', patterns: [/marital status/], types: CHOICE.concat(['text']), sensitive: true, confirm: true },
  { key: 'careerBreakRestart', patterns: [/restarting after (a )?career break/, /\bcareer break\b/, /returning (to work )?after a break/, /restart your (journey|career) after/], types: CHOICE, sensitive: true, confirm: true },
  { key: 'disabilityStatus', patterns: [/^disability( status)?$/], types: CHOICE, sensitive: true, confirm: true },
  { key: 'linkedinUrl', patterns: [/linkedin/], types: ['url', 'text'] },
  { key: 'portfolioUrl', patterns: [/^(portfolio|personal website|website|github)( url| link)?$/], types: ['url', 'text'] },

  // ---------------------------------------------------------------- current role
  { key: 'currentCompany', patterns: [/^current (company|employer|organisation|organization)( name)?$/, /^present (company|employer)/, /^current company\b/], types: TEXT.concat(['select']) },
  { key: 'currentDesignation', patterns: [/^current (designation|title|job title|role|position)$/, /^present designation/, /^current designation\b/], types: TEXT.concat(['select']) },
  { key: 'currentDepartment', patterns: [/^current (department|function)/], types: TEXT.concat(['select']) },
  { key: 'currentIndustry', patterns: [/^current industry/], types: TEXT.concat(['select']) },

  // ---------------------------------------------------------------- disability section (sensitive)
  { key: 'hasDisability', patterns: [/are you a person with (a )?disabilit/, /person with disabilit/, /do you have (a |any )?disabilit/], types: CHOICE, sensitive: true, confirm: true },
  { key: 'disabilityType', patterns: [/type of disabilit/, /disability type/, /nature of disabilit/], types: CHOICE.concat(['text']), sensitive: true, confirm: true },
  { key: 'disabilityPercentage', patterns: [/percentage of disabilit/, /disability percentage/], types: NUM.concat(['select']), sensitive: true, confirm: true },
  { key: 'disabilityIssuingAuthority', patterns: [/issuing authority/], sections: S_DISABILITY, types: TEXT.concat(['select']), sensitive: true, confirm: true },
  { key: 'disabilityCertificateDate', patterns: [/certificate date/, /date of (issue|certificate)/], sections: S_DISABILITY, types: DATE, sensitive: true, confirm: true },
  { key: 'disabilityCertificateNumber', patterns: [/certificate number/, /\budid\b/], sections: S_DISABILITY, types: TEXT, sensitive: true, confirm: true },

  // ---------------------------------------------------------------- declarations (never automatic)
  { key: 'typedSignature', patterns: [/typed signature/, /^(e ?|electronic )?signature$/, /i (hereby )?(declare|certify|confirm) that/], types: ['checkbox', 'text'], declaration: true },

  // ---------------------------------------------------------------- notice period
  { key: 'servingNotice', patterns: [/(are you )?serving (your )?notice( period)?/], exclude: [/since|start|from/], types: CHOICE },
  { key: 'noticeStartDate', patterns: [/serving notice since/, /notice (period )?(start|since)/], types: DATE },
  { key: 'noticePeriod', patterns: [/^notice period( duration| in days| days)?$/, /^(what is your )?notice period/], exclude: [/serving|since|start/], types: CHOICE.concat(['text', 'number']) },
  { key: 'lastWorkingDay', patterns: [/last working (day|date)/, /^lwd$/], exclude: [/^if no\b/], types: DATE },
  { key: 'earliestJoiningDate', patterns: [/earliest (joining|start) date/, /^(expected )?(date of joining|joining date)$/, /available to (join|start)/], types: DATE },

  // ---------------------------------------------------------------- experience
  { key: 'experienceMonths', patterns: [/^(total )?experience in months$/, /^(total )?experience months$/, /^total experience in months/], exclude: [/relevant/], types: NUM.concat(['select']) },
  { key: 'relevantExperienceMonths', patterns: [/relevant experience in months/], types: NUM.concat(['select']) },
  { key: 'totalExperienceYears', patterns: [/^(total )?(work )?experience( in years)?$/, /^years of experience$/, /^total years of experience$/], exclude: [/relevant|months/], types: NUM.concat(['select']) },
  { key: 'relevantExperienceYears', patterns: [/relevant experience( in years)?$/], exclude: [/months/], types: NUM.concat(['select']) },

  // ---------------------------------------------------------------- compensation (each kept separate)
  { key: 'fixedAnnualPay', patterns: [/fixed (annual )?(pay|salary|ctc|compensation)/, /annual fixed (pay|salary|ctc|compensation)/], types: NUM },
  { key: 'variablePay', patterns: [/variable (annual )?(pay|salary|component|compensation)/, /annual variable/], types: NUM },
  { key: 'currentCtc', patterns: [/^current (annual )?(ctc|salary|compensation)$/, /^current ctc\b/, /^present ctc/], exclude: [/expected|fixed|variable/], types: NUM },
  { key: 'expectedCtc', patterns: [/expected (annual )?(ctc|salary|compensation)/], types: NUM },
  { key: 'otherBenefits', patterns: [/(any )?other benefits?/], types: TEXT },

  // ---------------------------------------------------------------- relatives (user decision)
  // On the IndiGo form this question is a free-text box, not Yes/No.
  { key: 'relativeHas', patterns: [/do you have (any )?relatives?/, /relatives? working (at|in|with)/, /any relative/], types: CHOICE.concat(['text']), group: 'relatives' },
  { key: 'relativeCompany', patterns: [/^company( name)?( if yes)?$/], sections: S_RELATIVES, types: CHOICE.concat(['text']), group: 'relatives' },
  { key: 'relativeName', patterns: [/name of (the )?relative/, /^relative('?s)? name$/, /^name$/], sections: S_RELATIVES, types: TEXT, group: 'relatives' },
  { key: 'relativeOtherRelationship', patterns: [/other relationship/], sections: S_RELATIVES, types: TEXT, group: 'relatives' },
  { key: 'relativeRelationship', patterns: [/^relationship$/, /^relation$/], exclude: [/other/], sections: S_RELATIVES, types: CHOICE.concat(['text']), group: 'relatives' },
  { key: 'relativeDesignation', patterns: [/^designation$/], sections: S_RELATIVES, types: TEXT, group: 'relatives' },

  // ---------------------------------------------------------------- documents
  { key: 'resume', patterns: [/resume|\bcv\b|curriculum vitae/], types: ['file'] },
  { key: 'coverLetter', patterns: [/cover (letter|note)/], types: ['file'] },
  { key: 'additionalDocuments', patterns: [/additional (documents?|attachments?)|other documents?|supporting documents?|^attachments?$/], types: ['file'] },
  { key: 'coverLetterText', patterns: [/cover (letter|note)/], types: ['textarea'] },

  // ---------------------------------------------------------------- work experience (repeatable)
  { key: 'workCurrentlyWorking', patterns: [/currently work(ing)?( here)?/, /^current (job|employer)$/, /^present$/, /i currently work here/], sections: S_WORK, types: ['checkbox', 'radio', 'select'], group: 'work' },
  { key: 'workFromDate', patterns: [/^(from|start)( date)?$/, /^date (from|of joining)$/], sections: S_WORK, types: DATE, group: 'work' },
  { key: 'workEndDate', patterns: [/^(to|end)( date)?$/, /^date (to|of leaving)$/], sections: S_WORK, types: DATE, group: 'work' },
  { key: 'workCompany', patterns: [/^(company|employer|organisation|organization)( name)?$/], sections: S_WORK, types: TEXT.concat(['select']), group: 'work' },
  { key: 'workIndustry', patterns: [/^industry$/], sections: S_WORK, types: TEXT.concat(['select']), group: 'work' },
  { key: 'workDesignation', patterns: [/^(designation|job title|title|role|position)$/], sections: S_WORK, types: TEXT.concat(['select']), group: 'work' },
  { key: 'workFunction', patterns: [/^(function|department|function \/ department)$/, /^function department$/], sections: S_WORK, types: TEXT.concat(['select']), group: 'work' },
  { key: 'workCountry', patterns: [/^country$/], sections: S_WORK, types: CHOICE.concat(['text']), group: 'work' },
  { key: 'workState', patterns: [/^(state|province|state province)$/], sections: S_WORK, types: CHOICE.concat(['text']), group: 'work' },
  { key: 'workCity', patterns: [/^city$/], sections: S_WORK, types: CHOICE.concat(['text']), group: 'work' },
  { key: 'workSkills', patterns: [/^skills?( used)?$/], sections: S_WORK, types: TEXT.concat(['multiselect']), group: 'work' },

  // ---------------------------------------------------------------- languages (repeatable)
  { key: 'language', patterns: [/^language( name)?$/], sections: S_LANG, types: CHOICE.concat(['text']), group: 'language' },
  { key: 'languageVariant', patterns: [/variant|dialect/], sections: S_LANG, types: CHOICE.concat(['text']), group: 'language' },
  { key: 'languageSpeaking', patterns: [/speak/], sections: S_LANG, types: CHOICE.concat(['text']), group: 'language' },
  { key: 'languageReading', patterns: [/read/], sections: S_LANG, types: CHOICE.concat(['text']), group: 'language' },
  { key: 'languageWriting', patterns: [/writ/], sections: S_LANG, types: CHOICE.concat(['text']), group: 'language' },

  // ---------------------------------------------------------------- mobility / extra
  { key: 'willingToRelocate', patterns: [/(willing|open|ready) to relocate/, /^relocat/], types: CHOICE },
  { key: 'professionalAchievements', patterns: [/professional achievements?/], types: TEXT },
  { key: 'extracurricularAcademicProfessional', patterns: [/extra ?curricular.*(academic|professional)/, /academic (and|&) professional (experience|activities)/], types: TEXT },
  { key: 'hobbiesInterests', patterns: [/hobbies/, /^interests?$/, /extra ?curricular activities \/ hobbies/], types: TEXT },

  // ---------------------------------------------------------------- aviation: cadet evaluation history
  { key: 'cadetAssessmentStage', patterns: [/assessment stage/], sections: S_CADET, types: CHOICE.concat(['text']), group: 'cadet' },
  { key: 'cadetFtoName', patterns: [/flight training organisation( name)?/, /fto name/], sections: S_CADET, types: CHOICE.concat(['text']), group: 'cadet' },
  { key: 'cadetLastAttemptDate', patterns: [/last attempt date/], sections: S_CADET, types: DATE, group: 'cadet' },
  { key: 'cadetAttempts', patterns: [/number of attempts/], sections: S_CADET, types: NUM.concat(['select']), group: 'cadet' },
  { key: 'cadetAttemptResult', patterns: [/attempt result/, /^result$/], sections: S_CADET, types: CHOICE.concat(['text']), group: 'cadet' },

  // ---------------------------------------------------------------- aviation: aircraft (repeatable)
  { key: 'aircraftType', patterns: [/type of aircraft/, /aircraft type/], sections: S_AIRCRAFT, types: CHOICE.concat(['text']), group: 'aircraft' },
  { key: 'aircraftName', patterns: [/aircraft name/], sections: S_AIRCRAFT, types: CHOICE.concat(['text']), group: 'aircraft' },
  { key: 'aircraftMtow', patterns: [/maximum take off weight/], sections: S_AIRCRAFT, types: NUM, group: 'aircraft' },
  { key: 'aircraftCaptainHours', patterns: [/^captain( hours)?$/], sections: S_AIRCRAFT, types: NUM, group: 'aircraft' },
  { key: 'aircraftCopilotHours', patterns: [/^co ?pilot( hours)?$/], sections: S_AIRCRAFT, types: NUM, group: 'aircraft' },
  { key: 'aircraftTotalHours', patterns: [/^total( hours)?$/], sections: S_AIRCRAFT, types: NUM, group: 'aircraft' },
];

module.exports = { DICTIONARY, SECTION_PATTERNS: { S_RELATIVES, S_WORK, S_LANG, S_AIRCRAFT, S_CADET, S_DISABILITY, S_REFERENCE, S_DECLARATION } };
