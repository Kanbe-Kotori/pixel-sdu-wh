export const seasons = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = typeof seasons[number];
export type SeasonChange = (season:Season)=>void;

// Snow cover describes settled snow, independent of precipitation.
export const climate = {
  spring: {sky:0x79c5ec, horizon:0xfff3db, lawn:0x96c669, lake:0x48abb4, sun:0xffefd6, snow:0},
  summer: {sky:0x52ade9, horizon:0xe0f4f9, lawn:0x72ae61, lake:0x299dad, sun:0xfff1d9, snow:0},
  autumn: {sky:0x62afe0, horizon:0xffeccb, lawn:0xb5a459, lake:0x398ca4, sun:0xffdeb0, snow:0},
  winter: {sky:0x85b9de, horizon:0xe5f0ff, lawn:0xe5f0f6, lake:0x6a9db3, sun:0xffebcb, snow:1},
} satisfies Record<Season, Record<string,number>>;
