import { DeveloperProfile } from '../models/DeveloperProfile.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';

// 1. Get Public Developer Profile
export const getDeveloperProfile = async (req, res, next) => {
  try {
    let profile = await DeveloperProfile.findOne();

    if (!profile) {
      profile = await DeveloperProfile.create({
        name: 'Sufian',
        title: 'Full-Stack MERN & AI Systems Architect',
        bio: 'Passionate software engineer specialized in building high-performance, real-time web applications, scalable cloud backends, and collaborative enterprise platforms.',
        skills: [
          'React 19',
          'Node.js',
          'Express v5',
          'MongoDB Atlas',
          'Socket.IO',
          'Tailwind CSS v4',
          'Vitest',
          'REST & Realtime Architecture',
        ],
        github: 'https://github.com',
        linkedin: 'https://linkedin.com',
        portfolio: 'https://taskflow.dev',
        email: 'superadmin@taskflow.dev',
        availability: 'Available for High-Impact Projects',
        location: 'Global / Remote',
      });
    }

    return sendSuccess(res, 200, 'Developer profile retrieved', { profile });
  } catch (error) {
    next(error);
  }
};

// 2. Update Developer Profile (SuperAdmin Only)
export const updateDeveloperProfile = async (req, res, next) => {
  try {
    if (!req.user.isSuperAdmin) {
      return next(
        new AppError('Access forbidden: Only SuperAdmin can modify developer profile', 403)
      );
    }

    const {
      name,
      title,
      bio,
      avatar,
      skills,
      github,
      linkedin,
      portfolio,
      email,
      availability,
      location,
    } = req.body;

    let profile = await DeveloperProfile.findOne();

    if (!profile) {
      profile = new DeveloperProfile();
    }

    if (name !== undefined) profile.name = name.trim();
    if (title !== undefined) profile.title = title.trim();
    if (bio !== undefined) profile.bio = bio.trim();
    if (avatar !== undefined) profile.avatar = avatar.trim();
    if (skills !== undefined) {
      profile.skills = Array.isArray(skills)
        ? skills
        : skills.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (github !== undefined) profile.github = github.trim();
    if (linkedin !== undefined) profile.linkedin = linkedin.trim();
    if (portfolio !== undefined) profile.portfolio = portfolio.trim();
    if (email !== undefined) profile.email = email.trim();
    if (availability !== undefined) profile.availability = availability.trim();
    if (location !== undefined) profile.location = location.trim();

    await profile.save();

    return sendSuccess(res, 200, 'Developer profile updated successfully', {
      profile,
    });
  } catch (error) {
    next(error);
  }
};
