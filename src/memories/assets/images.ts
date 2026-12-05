import stageFallback from './example-stage.svg';
import avatarFallback from './developer-avatar.svg';
// Private artwork is optional and excluded from Git. A fresh checkout uses original SVG illustrations.
const localImages=import.meta.glob(['./example-stage.jpg','./solar42.jpg'],{eager:true,query:'?url',import:'default'});
export const samplePhoto=(localImages['./example-stage.jpg'] as string|undefined)??stageFallback;
export const developerAvatar=(localImages['./solar42.jpg'] as string|undefined)??avatarFallback;
