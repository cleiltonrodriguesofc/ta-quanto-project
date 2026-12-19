import { UserProfile } from '@/types/user';
export const calculateLevel = (points: number) => Math.floor(Math.max(0, points) / 50) + 1;
export const calculateNextLevelProgress = (points: number) => {
    const level = calculateLevel(points);
    const progress = Math.max(0, points) - (level - 1) * 50;
    return { level, progress, totalNeeded: 50, percent: progress / 50 };
};
export const getBadges = (profile: UserProfile): string[] => profile.badges || [];
