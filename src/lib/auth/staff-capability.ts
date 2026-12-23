import type { StaffRole } from "@/types/enums";
import { nativeCapabilityFor } from "./native-capabilities";
import { ROLE_CAPABILITIES, type Capability } from "./roles";

export type CapabilityHolder = {
  role: StaffRole;
  /** The database's own names for what this person may do. */
  assignedCapabilities?: readonly string[];
};

/**
 * The page guard's rule: the capabilities the database gave this person decide;
 * the website's copy of the role's powers only stands in when there are none
 * to go by. It decides what to show. Every database read checks again.
 */
export function staffHoldsCapability(staff: CapabilityHolder, capability: Capability): boolean {
  return staff.assignedCapabilities
    ? staff.assignedCapabilities.includes(nativeCapabilityFor(capability))
    : ROLE_CAPABILITIES[staff.role].has(capability);
}
