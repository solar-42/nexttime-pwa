import {it,expect} from 'vitest';
import {outputDimensions,validateOutput} from '../src/media/policy';
it('preserves aspect ratio, caps landscape/portrait and never upscales',()=>{expect(outputDimensions(3840,2160,720)).toEqual({width:1280,height:720});expect(outputDimensions(2160,3840,720)).toEqual({width:720,height:1280});expect(outputDimensions(640,480,1080)).toEqual({width:640,height:480});expect(()=>outputDimensions(0,480,720)).toThrow();});
it('rejects truncated and missing-audio output even after encoder success',()=>{expect(()=>validateOutput(60,10,1,1,100)).toThrow();expect(()=>validateOutput(60,60,1,0,100)).toThrow();expect(()=>validateOutput(60,60,0,0,0)).toThrow();expect(()=>validateOutput(60,60.02,1,1,100)).not.toThrow();});
