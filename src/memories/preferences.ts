export const palettes = [
  { id: 'moss', label: '苔绿', colors: ['#405d4b', '#e9eee5', '#faf8f4'] },
  { id: 'sea', label: '海盐蓝', colors: ['#3b607b', '#e5edf3', '#f7f9fb'] },
  { id: 'rose', label: '晚霞粉', colors: ['#8c4f63', '#f3e6eb', '#fcf7f8'] },
  { id: 'apricot', label: '暖杏', colors: ['#855831', '#f3e9d9', '#fcf8f1'] },
] as const;
export type Palette = typeof palettes[number]['id'];
export type Appearance = 'auto' | 'light' | 'dark';
export type ProfileRole = 'user' | 'assistant';
export interface Profile { name: string; avatar: string; image: string }
const commonAvatars = [['🌿', '一片绿叶'], ['🌙', '一弯月亮'], ['🌷', '一朵花'], ['🎧', '听歌的人'],
  ['🐱', '小猫'], ['😺', '笑脸猫'], ['😽', '亲亲猫'], ['🐈', '散步猫'], ['😊', '微笑'], ['🥰', '喜爱'],
  ['😎', '酷酷'], ['🤗', '拥抱'], ['🐶', '小狗'], ['🐰', '兔子'], ['🐼', '熊猫'], ['🦊', '狐狸'],
  ['🐻', '小熊'], ['🐧', '企鹅'], ['🦋', '蝴蝶'], ['🌻', '向日葵'], ['🍀', '幸运草'], ['⭐', '星星'],
  ['🌈', '彩虹'], ['🎵', '音符'], ['❤️', '爱心']] as const;
export const avatars = {
  user: commonAvatars,
  assistant: [commonAvatars[4], ...commonAvatars.filter(([emoji]) => emoji !== '🐱')],
};
export function defaultProfile(role: ProfileRole): Profile {
  return { name: role === 'user' ? '听歌的人' : '小猫助手', avatar: avatars[role][0][0], image: '' };
}
export function normalizeProfile(role: ProfileRole, value?: Partial<Profile> | null): Profile {
  const defaults = defaultProfile(role);
  return {
    name: typeof value?.name === 'string' ? Array.from(value.name.trim()).slice(0, 20).join('') || defaults.name : defaults.name,
    avatar: avatars[role].some(([avatar]) => avatar === value?.avatar) ? value!.avatar! : defaults.avatar,
    image: typeof value?.image === 'string' && value.image.length < 200_000 && /^data:image\/jpeg;base64,[\w+/=]+$/.test(value.image) ? value.image : '',
  };
}
export const settingsKey = 'nexttime.product.settings';
export function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? '{}');
    return {
      appearance: (saved?.theme === 'light' || saved?.theme === 'dark' ? saved.theme : 'auto') as Appearance,
      palette: (palettes.find(item => item.id === saved?.palette)?.id ?? 'moss') as Palette,
      resolution: 720,
      user: normalizeProfile('user', saved?.user),
      assistant: normalizeProfile('assistant', saved?.assistant),
    };
  } catch {
    return { appearance: 'auto' as Appearance, palette: 'moss' as Palette, resolution: 720,
      user: defaultProfile('user'), assistant: defaultProfile('assistant') };
  }
}

export async function prepareAvatar(file: File): Promise<string> {
  if (file.size > 12 * 1024 * 1024) throw new Error('请选择 12 MB 以内的图片。');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error('无法读取这张图片，请试用 JPG、PNG 或 WebP。'); });
    const size = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    if (!size || !context) throw new Error('无法生成头像，请换一张图片。');
    context.fillStyle = '#fffdfa';
    context.fillRect(0, 0, 256, 256);
    context.drawImage(image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size, 0, 0, 256, 256);
    return canvas.toDataURL('image/jpeg', .82);
  } finally { URL.revokeObjectURL(url); }
}
