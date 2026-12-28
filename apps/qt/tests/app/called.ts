/** What the app is called (`packages/contracts/src/brand.ts`), at `OMP_TEST_BRAND` where the suite runs apart. */
const { brand } = (await import(
  process.env.OMP_TEST_BRAND ?? "../../../../packages/contracts/src/brand"
)) as typeof import("../../../../packages/contracts/src/brand");

export const NAME = brand.name;
