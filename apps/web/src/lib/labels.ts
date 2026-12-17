/**
 * Names for the follow relationship, in one place so they are easy to swap.
 * "followers" are people who follow you; "following" are cooks you follow.
 * "theirFollowers" is the followers name on someone else's profile.
 * Change ACTIVE to try another pair.
 */
export const FOLLOW_NAME_OPTIONS = {
  regulars: {
    followers: "My Regulars",
    theirFollowers: "Regulars",
    following: "Go-tos",
    follow: "Add to Go-tos",
    unfollow: "Remove from Go-tos",
  },
  patrons: {
    followers: "Patrons",
    theirFollowers: "Patrons",
    following: "Favorites",
    follow: "Favorite",
    unfollow: "Unfavorite",
  },
  tasters: {
    followers: "Taste Testers",
    theirFollowers: "Taste Testers",
    following: "Muses",
    follow: "Make my Muse",
    unfollow: "Remove Muse",
  },
  table: {
    followers: "At My Table",
    theirFollowers: "At Their Table",
    following: "Kitchens I Visit",
    follow: "Visit their kitchen",
    unfollow: "Stop visiting",
  },
} as const;

const ACTIVE: keyof typeof FOLLOW_NAME_OPTIONS = "regulars";
export const FOLLOW = FOLLOW_NAME_OPTIONS[ACTIVE];
