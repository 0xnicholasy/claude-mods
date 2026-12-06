// Pure logic lives in modules like this one, each with a test beside it; register.tsx only wires hooks.
export const greeting = (mod: string): string => `${mod} is loaded`
