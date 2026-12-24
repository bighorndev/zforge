// The few things that change per launch. Empty strings hide what they drive.
// CA: the coin's contract address (copy chip in the bar and the footer). X: the account on X (round button and footer link).
// MINING: the transparent Zcash address the machine's pool pays (its pool account is read live from 2Miners).
// ROOM: where the room engine answers (/api/room on the same host); empty uses the shipped snapshot only.
// FORGE: the creator every coin launched from the mining room names. Empty means whoever created $ZFORGE, read from
// its pump.fun curve, so its fees and theirs land in one creator vault.
export const CA = '98PMW2NNnnYWeojLVMh4J4WmT8PaYoApXBhtXqwPpump';
export const X = 'https://x.com/zforgedotcash';
export const MINING = '';
export const ROOM = '/api/room';
export const FORGE = '';
