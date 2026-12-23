// The few things that change per launch. Empty strings hide what they drive.
// CA: the coin's contract address (copy chip in the bar and the footer). X: the account on X (round button and footer link).
// MINING: the transparent Zcash address the machine's pool pays (its pool account is read live from 2Miners).
// ROOM: where the room engine answers (/api/room on the same host); empty uses the shipped snapshot only.
export const CA = 'D7ptQppaNSMreo4fPHZJoDYkm2csnh4f9KrEGoKspump';
export const X = '';
export const MINING = '';
export const ROOM = '/api/room';
