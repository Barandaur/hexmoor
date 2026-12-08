export interface Track {
  id: string;
  title: string;
  author: string;
  url: string;
  source: string;
}

export const RECORDED_TRACKS: Track[] = [
  { id: 'sunset-plains', title: 'Sunset Plains', author: 'yoiyami', url: 'music/sunset-plains.mp3', source: 'https://opengameart.org/content/sunset-plains' },
  { id: 'the-bards-tale', title: "The Bard's Tale", author: 'RandomMind', url: 'music/the-bards-tale.mp3', source: 'https://opengameart.org/content/medieval-the-bards-tale' },
  { id: 'town-theme', title: 'Town Theme', author: 'cynicmusic', url: 'music/town-theme.mp3', source: 'https://opengameart.org/content/town-theme-rpg' },
  { id: 'the-old-tower-inn', title: 'The Old Tower Inn', author: 'RandomMind', url: 'music/the-old-tower-inn.mp3', source: 'https://opengameart.org/content/medieval-the-old-tower-inn' },
];
