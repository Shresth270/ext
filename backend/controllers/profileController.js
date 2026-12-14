const profileService = require('../services/profile/profileService');

async function getProfile(req, res) {
  const profile = await profileService.getProfile(req.user._id);
  res.json({ profile, completeness: profileService.completeness(profile) });
}

async function updateProfile(req, res) {
  const profile = await profileService.updateProfile(req.user._id, req.body);
  res.json({ profile, completeness: profileService.completeness(profile) });
}

module.exports = { getProfile, updateProfile };
