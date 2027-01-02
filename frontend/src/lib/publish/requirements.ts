import FileJson from '@lucide/svelte/icons/file-json';
import Package from '@lucide/svelte/icons/package';
import WifiOff from '@lucide/svelte/icons/wifi-off';
import GalleryThumbnails from '@lucide/svelte/icons/gallery-thumbnails';
import Image from '@lucide/svelte/icons/image';
import { product } from '#lib/site.ts';

export const manifest = `{
  "name": "Climb",
  "slug": "climb",
  "description": "A one-screen platformer.",
  "version": "1.0.0",
  "engine": "phaser",
  "entryPoint": "index.html",
  "tier": "open",
  "license": { "code": "MIT", "assets": "CC-BY-4.0" },
  "authors": [{ "name": "Ann", "github": "ann" }],
  "controls": [{ "input": "Arrows", "action": "Move" }]
}`;

export const requirements = [
  {
    icon: FileJson,
    title: 'Add game.json at the root',
    text: 'Use the fields in the example. Only authors and controls are optional. Extra fields are refused. Pick an unused slug with lowercase letters, numbers and dashes.'
  },
  {
    icon: Package,
    title: 'Include index.html',
    text: 'Plain HTML games need only index.html at the root, game.json and the files they use. No package.json or build script is needed. If the game needs a build, add a build script to package.json that puts the game and index.html in dist/.'
  },
  {
    icon: WifiOff,
    title: 'Use relative paths',
    text: 'Use ./game.js, never /game.js. Keep all scripts, fonts, images and data inside the game. Nothing can load from other sites. The first screen must load without errors.'
  },
  {
    icon: GalleryThumbnails,
    title: 'Add a game thumbnail',
    text: 'Please include media/thumbnail.png (or .webp or .jpg) for game listings. It’s not required yet. Use a 16:9 image, at least 1280×720 and under 2 MB. If it doesn’t meet these limits, the build fails and tells you what to change.'
  },
  {
    icon: Image,
    title: 'Supply a preview',
    text: 'Add media/cover.png (or .webp or .jpg) and media/clip.mp4 to use your own previews. Otherwise we’ll try to capture them during play.',
    optional: true
  }
];

export const instructions = [
  `Prepare this browser game for ${product}. It needs a public GitHub repository I can push to. Check what’s missing, make the necessary changes and test the game. Ask me about licensing and credits before filling them in.`,
  ...requirements.map(item => item.title + (item.optional ? ' (optional)' : '') + '\n' + item.text),
  'Adapt this game.json example for this game and its engine.\n' + manifest
].join('\n\n');
