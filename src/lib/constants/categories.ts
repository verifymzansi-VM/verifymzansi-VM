import {
  BUSINESS_CATEGORY_LABELS,
  type ListingCategory,
  type BusinessCategory,
  type BusinessType,
} from "@/types/enums";
import { getVehicleMakeNames } from "@/lib/constants/sa-vehicles";
import {
  Baby,
  Building2,
  Car,
  Wrench,
  Smartphone,
  Sofa,
  Briefcase,
  Shirt,
  ShoppingCart,
  Sparkles,
  Utensils,
  CalendarDays,
  GraduationCap,
  Store,
  Home,
  MapPin,
  Globe,
  ShoppingBag,
  Wheat,
  type LucideIcon,
} from "lucide-react";

export interface CategoryDefinition {
  value: ListingCategory;
  label: string;
  icon: LucideIcon;
  description: string;
  attributeFields: AttributeField[];
}

export interface AttributeField {
  name: string;
  label: string;
  type: "text" | "number" | "select" | "boolean" | "checklist" | "date";
  required: boolean;
  /** Kept for search filters and older posts, but not asked in the form
   * (property's pets_allowed: the form asks pets_policy and mirrors it). */
  formHidden?: boolean;
  /** Saved with the post only, not a search field: never offered as a filter. */
  filterable?: false;
  options?: Array<string | { value: string; label: string }>;
  placeholder?: string;
  /** Longest text a text field accepts. */
  maxLength?: number;
  unit?: string;
  /** For cascading selects: name of the parent field this depends on (e.g. model depends on make) */
  dependsOn?: string;
  /** Optional parent value(s) required for this field to be shown */
  dependsOnValue?: string | string[];
}

export const ELECTRONICS_DEVICE_TYPES = [
  "Smartphone",
  "Tablet / iPad",
  "Laptop",
  "Desktop PC",
  "Gaming Console",
  "Video Games",
  "Monitors & TVs",
  "PC Components",
  "Smartwatch / Wearable",
  "Audio & Headphones",
  "Cameras & Drones",
  "Accessories",
] as const;

export const CATEGORIES: CategoryDefinition[] = [
  {
    value: "property",
    label: "Property (For Sale & To Rent)",
    icon: Building2,
    description: "Houses, apartments, commercial space, and land.",
    attributeFields: [
      {
        name: "property_type",
        label: "Property Type",
        type: "select",
        required: true,
        options: [
          { value: "house", label: "House" },
          { value: "apartment", label: "Apartment / Flat" },
          { value: "land", label: "Land / Plot" },
          { value: "commercial", label: "Commercial" },
          { value: "room", label: "Room" },
        ],
      },
      {
        name: "listing_intent",
        label: "Listing Intent",
        type: "select",
        required: true,
        options: [
          { value: "sale", label: "For Sale" },
          { value: "rent", label: "To Rent" },
        ],
      },
      {
        name: "monthly_rent_zar",
        label: "Monthly Rent",
        type: "number",
        required: false,
        unit: "R/month",
        dependsOn: "listing_intent",
        dependsOnValue: "rent",
      },
      {
        name: "bedrooms",
        label: "Bedrooms",
        type: "number",
        required: false,
      },
      {
        name: "bathrooms",
        label: "Bathrooms",
        type: "number",
        required: false,
      },
      {
        name: "parking_spots",
        label: "Parking Spaces",
        type: "number",
        required: false,
      },
      {
        name: "floor_size_sqm",
        label: "Floor Size",
        type: "number",
        required: false,
        unit: "m²",
      },
      {
        name: "erf_size_sqm",
        label: "Erf / Stand Size",
        type: "number",
        required: false,
        unit: "m²",
      },
      {
        name: "furnished",
        label: "Furnished",
        type: "boolean",
        required: false,
      },
      {
        name: "pets_allowed",
        label: "Pets Allowed",
        type: "boolean",
        required: false,
        formHidden: true,
      },
      {
        name: "pets_policy",
        label: "Pets",
        type: "select",
        required: false,
        filterable: false,
        options: [
          { value: "allowed", label: "Allowed" },
          { value: "not_allowed", label: "Not allowed" },
          { value: "ask", label: "Ask" },
        ],
      },
      {
        name: "levy_zar",
        label: "Levy / Body Corporate",
        type: "number",
        required: false,
        unit: "R/month",
      },
      {
        name: "rates_taxes_zar",
        label: "Rates & Taxes",
        type: "number",
        required: false,
        unit: "R/month",
      },
      {
        name: "property_subtype",
        label: "Property Sub-type",
        type: "select",
        required: false,
        options: [
          { value: "townhouse", label: "Townhouse" },
          { value: "cluster", label: "Cluster" },
          { value: "simplex", label: "Simplex" },
          { value: "duplex", label: "Duplex" },
          { value: "freestanding", label: "Freestanding" },
          { value: "sectional_title", label: "Sectional Title" },
          { value: "estate", label: "Estate" },
        ],
      },
      {
        name: "security_features",
        label: "Security Features",
        type: "checklist",
        required: false,
        options: [
          { value: "security_estate", label: "Security Estate" },
          { value: "electric_fence", label: "Electric Fence" },
          { value: "alarm", label: "Alarm" },
          { value: "armed_response", label: "Armed Response" },
          { value: "security_guards", label: "Security Guards" },
          { value: "cctv", label: "CCTV" },
          { value: "burglar_bars", label: "Burglar Bars" },
          { value: "security_gate", label: "Security Gate" },
        ],
      },
      {
        name: "pool",
        label: "Swimming Pool",
        type: "boolean",
        required: false,
      },
      {
        name: "garden",
        label: "Garden",
        type: "select",
        required: false,
        options: [
          { value: "none", label: "None" },
          { value: "small", label: "Small" },
          { value: "medium", label: "Medium" },
          { value: "large", label: "Large" },
          { value: "communal", label: "Communal" },
        ],
      },
      {
        name: "domestic_quarters",
        label: "Domestic Quarters / Flatlet",
        type: "boolean",
        required: false,
      },
      {
        name: "garage",
        label: "Garages",
        type: "number",
        required: false,
      },
      {
        name: "carport",
        label: "Carports",
        type: "number",
        required: false,
      },
      {
        name: "energy_features",
        label: "Energy Features",
        type: "checklist",
        required: false,
        options: [
          { value: "solar_panels", label: "Solar Panels" },
          { value: "inverter", label: "Inverter" },
          { value: "generator", label: "Generator" },
          { value: "gas", label: "Gas" },
          { value: "prepaid_electricity", label: "Prepaid Electricity" },
          { value: "solar_geyser", label: "Solar Geyser" },
        ],
      },
      {
        name: "water_source",
        label: "Water Source",
        type: "checklist",
        required: false,
        options: [
          { value: "municipal", label: "Municipal" },
          { value: "borehole", label: "Borehole" },
          { value: "jojo_tank", label: "JoJo Tank" },
          { value: "rainwater_harvesting", label: "Rainwater Harvesting" },
        ],
      },
      {
        name: "fibre",
        label: "Fibre Internet",
        type: "select",
        required: false,
        options: [
          { value: "not_available", label: "Not Available" },
          { value: "fibre_ready", label: "Fibre Ready" },
          { value: "fibre_installed", label: "Fibre Installed" },
        ],
      },
      {
        name: "available_from",
        label: "Available from",
        type: "date",
        required: false,
      },
      {
        name: "deposit_zar",
        label: "Deposit",
        type: "number",
        required: false,
        filterable: false,
        placeholder: "Amount in rand",
        dependsOn: "listing_intent",
        dependsOnValue: "rent",
      },
      {
        name: "lease_term",
        label: "Lease term",
        type: "select",
        required: false,
        filterable: false,
        dependsOn: "listing_intent",
        dependsOnValue: "rent",
        options: [
          { value: "month_to_month", label: "Month to month" },
          { value: "6_months", label: "6 months" },
          { value: "12_months", label: "12 months" },
          { value: "24_months", label: "24 months" },
        ],
      },
      {
        name: "utilities_included",
        label: "Included in the rent",
        type: "checklist",
        required: false,
        filterable: false,
        dependsOn: "listing_intent",
        dependsOnValue: "rent",
        options: [
          { value: "prepaid_electricity", label: "Prepaid electricity" },
          { value: "water", label: "Water" },
        ],
      },
      {
        name: "occupation_date",
        label: "Occupation date",
        type: "date",
        required: false,
        filterable: false,
        dependsOn: "listing_intent",
        dependsOnValue: "sale",
      },
    ],
  },
  {
    value: "vehicles",
    label: "Vehicles (Cars, Bakkies & Commercial)",
    icon: Car,
    description: "Passenger cars, SUVs, bakkies, trucks, and bikes.",
    attributeFields: [
      {
        name: "make",
        label: "Make",
        type: "select",
        required: true,
        options: getVehicleMakeNames(),
      },
      {
        name: "model",
        label: "Model",
        type: "select",
        required: true,
        dependsOn: "make",
        options: [], // populated dynamically based on selected make
      },
      {
        name: "year",
        label: "Year",
        type: "number",
        required: true,
      },
      {
        name: "mileage_km",
        label: "Mileage",
        type: "number",
        required: true,
        unit: "km",
      },
      {
        name: "transmission",
        label: "Transmission",
        type: "select",
        required: true,
        options: [
          { value: "manual", label: "Manual" },
          { value: "automatic", label: "Automatic" },
        ],
      },
      {
        name: "fuel_type",
        label: "Fuel Type",
        type: "select",
        required: true,
        options: [
          { value: "petrol", label: "Petrol" },
          { value: "diesel", label: "Diesel" },
          { value: "electric", label: "Electric" },
          { value: "hybrid", label: "Hybrid" },
        ],
      },
      {
        name: "body_type",
        label: "Body Type",
        type: "select",
        required: false,
        options: [
          { value: "hatchback", label: "Hatchback" },
          { value: "sedan", label: "Sedan" },
          { value: "suv", label: "SUV" },
          { value: "bakkie", label: "Bakkie" },
          { value: "van", label: "Van" },
          { value: "coupe", label: "Coupe" },
          { value: "other", label: "Other" },
        ],
      },
      {
        name: "colour",
        label: "Colour",
        type: "select",
        required: false,
        options: [
          { value: "White", label: "White" },
          { value: "Black", label: "Black" },
          { value: "Silver", label: "Silver" },
          { value: "Grey", label: "Grey" },
          { value: "Blue", label: "Blue" },
          { value: "Red", label: "Red" },
          { value: "Brown", label: "Brown" },
          { value: "Gold", label: "Gold" },
          { value: "Green", label: "Green" },
          { value: "Orange", label: "Orange" },
          { value: "Yellow", label: "Yellow" },
          { value: "Maroon", label: "Maroon" },
          { value: "Beige", label: "Beige" },
          { value: "Other", label: "Other" },
        ],
      },
      {
        name: "variant",
        label: "Variant / Trim",
        type: "text",
        required: false,
        placeholder: "e.g. 1.4 TSI Comfortline",
      },
      {
        name: "engine_capacity_cc",
        label: "Engine Size",
        type: "number",
        required: false,
        unit: "cc",
      },
      {
        name: "drive_type",
        label: "Drive Type",
        type: "select",
        required: false,
        options: [
          { value: "2wd", label: "2WD" },
          { value: "4wd", label: "4WD" },
          { value: "awd", label: "AWD" },
        ],
      },
      {
        name: "number_of_doors",
        label: "Doors",
        type: "select",
        required: false,
        options: [
          { value: "2", label: "2" },
          { value: "3", label: "3" },
          { value: "4", label: "4" },
          { value: "5", label: "5" },
        ],
      },
      {
        name: "service_history",
        label: "Service History",
        type: "select",
        required: true,
        options: [
          { value: "full", label: "Full Service History" },
          { value: "partial", label: "Partial Service History" },
          { value: "none", label: "No Service History" },
        ],
      },
      {
        name: "number_of_owners",
        label: "Previous Owners",
        type: "number",
        required: false,
      },
      {
        name: "accident_free",
        label: "Accident Free",
        type: "boolean",
        required: false,
      },
      {
        name: "registration_province",
        label: "Registration Province",
        type: "select",
        required: false,
        options: [
          { value: "EC", label: "Eastern Cape" },
          { value: "FS", label: "Free State" },
          { value: "GP", label: "Gauteng" },
          { value: "KZN", label: "KwaZulu-Natal" },
          { value: "LP", label: "Limpopo" },
          { value: "MP", label: "Mpumalanga" },
          { value: "NC", label: "Northern Cape" },
          { value: "NW", label: "North West" },
          { value: "WC", label: "Western Cape" },
        ],
      },
      {
        name: "extras",
        label: "Vehicle Extras",
        type: "checklist",
        required: false,
        options: [
          { value: "sunroof", label: "Sunroof" },
          { value: "leather_seats", label: "Leather Seats" },
          { value: "towbar", label: "Towbar" },
          { value: "canopy", label: "Canopy" },
          { value: "roll_bar", label: "Roll Bar" },
          { value: "nudge_bar", label: "Nudge Bar" },
          { value: "bull_bar", label: "Bull Bar" },
          { value: "roof_rack", label: "Roof Rack" },
          { value: "diff_lock", label: "Diff Lock" },
          { value: "cruise_control", label: "Cruise Control" },
          { value: "bluetooth", label: "Bluetooth" },
          { value: "reverse_camera", label: "Reverse Camera" },
          { value: "parking_sensors", label: "Parking Sensors" },
          { value: "heated_seats", label: "Heated Seats" },
          { value: "electric_windows", label: "Electric Windows" },
          { value: "air_conditioning", label: "Air Conditioning" },
          { value: "sat_nav", label: "Sat Nav / GPS" },
        ],
      },
      {
        name: "finance_available",
        label: "Finance Available",
        type: "boolean",
        required: false,
      },
      {
        name: "trade_in_accepted",
        label: "Trade-In Accepted",
        type: "boolean",
        required: false,
      },
    ],
  },
  {
    value: "auto_parts",
    label: "Auto Parts & Accessories",
    icon: Wrench,
    description: "Vehicle parts, spares, tools, alloys, and sound systems.",
    attributeFields: [
      {
        name: "part_type",
        label: "Part Type",
        type: "select",
        required: true,
        options: [
          "engine",
          "body",
          "electrical",
          "suspension",
          "brakes",
          "wheels",
          "interior",
          "audio",
          "tools",
          "other",
        ],
      },
      {
        name: "compatible_make",
        label: "Compatible Make(s)",
        type: "text",
        required: false,
        placeholder: "e.g. Universal, VW, Toyota",
      },
      {
        name: "compatible_model",
        label: "Compatible Model(s)",
        type: "text",
        required: false,
        placeholder: "e.g. Polo, Hilux",
      },
      {
        name: "oem_or_aftermarket",
        label: "OEM or Aftermarket",
        type: "select",
        required: false,
        options: [
          { value: "oem", label: "OEM" },
          { value: "aftermarket", label: "Aftermarket" },
        ],
      },
      {
        name: "part_condition",
        label: "Condition",
        type: "select",
        required: true,
        options: [
          { value: "new", label: "New" },
          { value: "used", label: "Used" },
          { value: "refurbished", label: "Refurbished" },
        ],
      },
      {
        name: "warranty_included",
        label: "Warranty Included",
        type: "boolean",
        required: false,
      },
      {
        name: "fitment_included",
        label: "Fitment / Installation Included",
        type: "boolean",
        required: false,
      },
      {
        name: "compatible_year_range",
        label: "Compatible Year Range",
        type: "text",
        required: false,
        placeholder: "e.g. 2015-2020",
      },
    ],
  },
  {
    value: "electronics",
    label: "Electronics & Tech",
    icon: Smartphone,
    description: "Phones, laptops, gaming consoles, TVs, and gadgets.",
    attributeFields: [
      {
        name: "device_type",
        label: "Device Type",
        type: "select",
        required: true,
        options: [...ELECTRONICS_DEVICE_TYPES],
      },
      {
        name: "brand",
        label: "Brand",
        type: "text",
        required: true,
        placeholder: "e.g. Apple, Samsung, Dell",
      },
      {
        name: "model_name",
        label: "Model",
        type: "text",
        required: false,
      },
      {
        name: "storage_gb",
        label: "Storage Capacity",
        type: "number",
        required: false,
        unit: "GB",
      },
      {
        name: "screen_size_inches",
        label: "Screen Size",
        type: "number",
        required: false,
        unit: "in",
      },
      {
        name: "warranty_months",
        label: "Warranty",
        type: "number",
        required: false,
        unit: "months",
      },
      {
        name: "network_lock",
        label: "Network Lock",
        type: "select",
        required: false,
        options: [
          { value: "unlocked", label: "Unlocked" },
          { value: "vodacom", label: "Vodacom" },
          { value: "mtn", label: "MTN" },
          { value: "cell_c", label: "Cell C" },
          { value: "telkom", label: "Telkom" },
          { value: "rain", label: "Rain" },
        ],
      },
      {
        name: "battery_health_pct",
        label: "Battery Health",
        type: "number",
        required: false,
        unit: "%",
      },
      {
        name: "ram_gb",
        label: "RAM",
        type: "number",
        required: false,
        unit: "GB",
      },
      {
        name: "original_accessories",
        label: "Original Accessories Included",
        type: "boolean",
        required: false,
      },
      {
        name: "activation_lock_clear",
        label: "Activation Lock Cleared",
        type: "boolean",
        required: false,
      },
    ],
  },
  {
    value: "home_lifestyle",
    label: "Home & Lifestyle",
    icon: Sofa,
    description: "Furniture, appliances, fashion, sports, pets, and baby items.",
    attributeFields: [
      {
        name: "sub_category",
        label: "Category",
        type: "select",
        required: true,
        options: [
          { value: "furniture", label: "Furniture & Decor" },
          { value: "appliances", label: "Home Appliances" },
          { value: "garden", label: "Garden & Outdoor" },
          { value: "decor", label: "Decor" },
          { value: "clothing", label: "Clothing & Beauty" },
          { value: "baby_kids", label: "Baby & Kids" },
          { value: "sports_outdoor", label: "Sports & Outdoor" },
          { value: "musical_instruments", label: "Musical Instruments" },
          { value: "books_stationery", label: "Books & Stationery" },
          { value: "tools_equipment", label: "Tools & Equipment" },
          { value: "other", label: "Other" },
        ],
      },
      {
        name: "material",
        label: "Material",
        type: "select",
        required: false,
        options: [
          { value: "Wood", label: "Wood" },
          { value: "Leather", label: "Leather" },
          { value: "Fabric", label: "Fabric" },
          { value: "Metal", label: "Metal" },
          { value: "Glass", label: "Glass" },
          { value: "Plastic", label: "Plastic" },
          { value: "Cotton", label: "Cotton" },
          { value: "Ceramic", label: "Ceramic" },
          { value: "Stone", label: "Stone" },
          { value: "Other", label: "Other" },
        ],
      },
      {
        name: "brand",
        label: "Brand",
        type: "text",
        required: false,
        placeholder: "e.g. Samsung, IKEA, Defy",
      },
      {
        name: "dimensions",
        label: "Dimensions",
        type: "text",
        required: false,
        placeholder: "e.g. 120cm × 60cm × 75cm",
      },
      {
        name: "delivery_available",
        label: "Delivery Available",
        type: "boolean",
        required: false,
      },
      {
        name: "power_rating",
        label: "Power Rating",
        type: "text",
        required: false,
        placeholder: "e.g. 1500W, A++ energy rating",
      },
    ],
  },
  {
    value: "jobs_services",
    label: "Jobs, Services & Other",
    icon: Briefcase,
    description: "Job vacancies, professional services, tradesmen, and events.",
    attributeFields: [
      {
        name: "job_type",
        label: "Job type",
        type: "select",
        required: true,
        options: [
          { value: "full_time", label: "Full Time" },
          { value: "part_time", label: "Part Time" },
          { value: "contract", label: "Contract" },
          { value: "freelance", label: "Freelance" },
          { value: "internship", label: "Internship" },
          { value: "learnership", label: "Learnership" },
          { value: "volunteer", label: "Volunteer" },
        ],
      },
      {
        name: "location_type",
        label: "Location Type",
        type: "select",
        required: true,
        options: [
          { value: "remote", label: "Remote" },
          { value: "hybrid", label: "Hybrid" },
          { value: "on_site", label: "On-Site" },
        ],
      },
      {
        name: "industry",
        label: "Industry",
        type: "select",
        required: false,
        options: [
          { value: "mining", label: "Mining" },
          { value: "construction", label: "Construction" },
          { value: "retail", label: "Retail" },
          { value: "hospitality", label: "Hospitality" },
          { value: "IT", label: "IT & Tech" },
          { value: "finance", label: "Finance" },
          { value: "healthcare", label: "Healthcare" },
          { value: "education", label: "Education" },
          { value: "agriculture", label: "Agriculture" },
          { value: "manufacturing", label: "Manufacturing" },
          { value: "logistics", label: "Logistics & Transport" },
          { value: "government", label: "Government" },
          { value: "legal", label: "Legal" },
          { value: "media", label: "Media & Marketing" },
          { value: "security", label: "Security" },
          { value: "other", label: "Other" },
        ],
      },
      {
        name: "experience_level",
        label: "Experience Level",
        type: "select",
        required: false,
        options: [
          { value: "entry_level", label: "Entry Level" },
          { value: "junior", label: "Junior" },
          { value: "mid_level", label: "Mid Level" },
          { value: "senior", label: "Senior" },
          { value: "executive", label: "Executive" },
        ],
      },
      {
        name: "qualification_required",
        label: "Qualification Required",
        type: "select",
        required: false,
        options: [
          { value: "none", label: "None" },
          { value: "matric", label: "Matric" },
          { value: "certificate", label: "Certificate" },
          { value: "diploma", label: "Diploma" },
          { value: "degree", label: "Degree" },
          { value: "postgraduate", label: "Postgraduate" },
        ],
      },
      {
        name: "salary_min",
        label: "Salary Min",
        type: "number",
        required: false,
        unit: "R",
      },
      {
        name: "salary_max",
        label: "Salary Max",
        type: "number",
        required: false,
        unit: "R",
      },
      {
        name: "salary_period",
        label: "Salary Period",
        type: "select",
        required: false,
        options: [
          { value: "per_hour", label: "Per Hour" },
          { value: "per_day", label: "Per Day" },
          { value: "per_month", label: "Per Month" },
          { value: "per_year", label: "Per Year" },
        ],
      },
      {
        name: "company_name",
        label: "Company Name",
        type: "text",
        required: false,
        placeholder: "e.g. Shoprite, MTN, Freelance",
      },
      {
        name: "benefits",
        label: "Benefits",
        type: "checklist",
        required: false,
        options: [
          { value: "medical_aid", label: "Medical Aid" },
          { value: "provident_fund", label: "Provident Fund" },
          { value: "pension", label: "Pension" },
          { value: "thirteenth_cheque", label: "13th Cheque" },
          { value: "annual_bonus", label: "Annual Bonus" },
          { value: "travel_allowance", label: "Travel Allowance" },
          { value: "housing_allowance", label: "Housing Allowance" },
          { value: "cell_phone_allowance", label: "Cell Phone Allowance" },
        ],
      },
      {
        name: "ee_preference",
        label: "Employment Equity",
        type: "select",
        required: false,
        options: [
          { value: "not_applicable", label: "Not Applicable" },
          { value: "aa_candidates_preferred", label: "AA Candidates Preferred" },
          { value: "open_to_all", label: "Open to All" },
        ],
      },
      {
        name: "application_deadline",
        label: "Application Deadline",
        type: "text",
        required: false,
        placeholder: "e.g. 30 April 2026",
      },
    ],
  },
  {
    value: "farming_agriculture",
    label: "Farming & Agriculture",
    icon: Wheat,
    description: "Livestock, crops, farm equipment, land, and farming services.",
    attributeFields: [
      {
        name: "farm_category",
        label: "Farm Category",
        type: "select",
        required: true,
        options: [
          { value: "livestock", label: "Livestock" },
          { value: "crops_seeds", label: "Crops & Seeds" },
          { value: "equipment_machinery", label: "Equipment & Machinery" },
          { value: "farm_land", label: "Farm Land" },
          { value: "feeds_supplements", label: "Feeds & Supplements" },
          { value: "farming_services", label: "Farming Services" },
          { value: "other", label: "Other" },
        ],
      },
      {
        name: "livestock_type",
        label: "Livestock Type",
        type: "select",
        required: false,
        dependsOn: "farm_category",
        dependsOnValue: "livestock",
        options: [
          { value: "cattle", label: "Cattle" },
          { value: "sheep", label: "Sheep" },
          { value: "goats", label: "Goats" },
          { value: "poultry", label: "Poultry" },
          { value: "pigs", label: "Pigs" },
          { value: "horses", label: "Horses" },
          { value: "game", label: "Game" },
          { value: "other", label: "Other" },
        ],
      },
      {
        name: "breed",
        label: "Breed",
        type: "text",
        required: false,
        placeholder: "e.g. Brahman, Nguni, Boer Goat",
        dependsOn: "farm_category",
        dependsOnValue: "livestock",
      },
      {
        name: "age_months",
        label: "Age",
        type: "number",
        required: false,
        unit: "months",
        dependsOn: "farm_category",
        dependsOnValue: "livestock",
      },
      {
        name: "quantity",
        label: "Quantity Available",
        type: "number",
        required: false,
      },
      {
        name: "equipment_condition",
        label: "Equipment Condition",
        type: "select",
        required: false,
        dependsOn: "farm_category",
        dependsOnValue: "equipment_machinery",
        options: [
          { value: "new", label: "New" },
          { value: "used", label: "Used" },
          { value: "refurbished", label: "Refurbished" },
        ],
      },
      {
        name: "hectares",
        label: "Farm Size",
        type: "number",
        required: false,
        unit: "ha",
        dependsOn: "farm_category",
        dependsOnValue: "farm_land",
      },
      {
        name: "irrigation",
        label: "Irrigation",
        type: "select",
        required: false,
        dependsOn: "farm_category",
        dependsOnValue: ["farm_land", "crops_seeds"],
        options: [
          { value: "none", label: "None" },
          { value: "drip", label: "Drip" },
          { value: "sprinkler", label: "Sprinkler" },
          { value: "pivot", label: "Pivot" },
          { value: "flood", label: "Flood" },
        ],
      },
      {
        name: "delivery_available",
        label: "Delivery Available",
        type: "boolean",
        required: false,
      },
    ],
  },
  {
    value: "baby_kids",
    label: "Baby & Kids",
    icon: Baby,
    description: "Clothing, toys, prams, car seats, nursery furniture, and school supplies.",
    attributeFields: [
      {
        name: "item_type",
        label: "Item Type",
        type: "select",
        required: true,
        options: [
          { value: "clothing", label: "Clothing" },
          { value: "toys", label: "Toys" },
          { value: "prams_strollers", label: "Prams & Strollers" },
          { value: "car_seats", label: "Car Seats" },
          { value: "feeding", label: "Feeding" },
          { value: "nursery_furniture", label: "Nursery Furniture" },
          { value: "maternity", label: "Maternity" },
          { value: "school_supplies", label: "School Supplies" },
          { value: "other", label: "Other" },
        ],
      },
      {
        name: "age_group",
        label: "Age Group",
        type: "select",
        required: false,
        options: [
          { value: "newborn_0_3m", label: "Newborn (0-3 months)" },
          { value: "infant_3_12m", label: "Infant (3-12 months)" },
          { value: "toddler_1_3y", label: "Toddler (1-3 years)" },
          { value: "preschool_3_6y", label: "Preschool (3-6 years)" },
          { value: "school_age_6_12y", label: "School Age (6-12 years)" },
          { value: "teen_12_plus", label: "Teen (12+)" },
        ],
      },
      {
        name: "gender",
        label: "Gender",
        type: "select",
        required: false,
        options: [
          { value: "unisex", label: "Unisex" },
          { value: "boys", label: "Boys" },
          { value: "girls", label: "Girls" },
        ],
      },
      {
        name: "brand",
        label: "Brand",
        type: "text",
        required: false,
        placeholder: "e.g. Chicco, Woolworths, Mr Price",
      },
      {
        name: "safety_certified",
        label: "Safety Certified (SABS)",
        type: "boolean",
        required: false,
      },
    ],
  },
];

// Reuse applicable details while exposing distinct customer-facing categories.
const homeCategory = CATEGORIES.find((c) => c.value === "home_lifestyle")!;
const homeSubcategory = homeCategory.attributeFields.find((f) => f.name === "sub_category");
const formerHomeOptions = homeSubcategory?.options ?? [];
const clothingFields = homeCategory.attributeFields.filter((f) =>
  ["material", "brand", "dimensions", "delivery_available"].includes(f.name)
);
// Clothing and sports ask size and who it is for (never Furniture's power rating).
const sizeAndGenderFields: AttributeField[] = [
  {
    name: "size",
    label: "Size",
    type: "text",
    required: false,
    filterable: false,
    maxLength: 20,
    placeholder: "e.g. M, 32, UK 8",
  },
  {
    name: "gender",
    label: "For",
    type: "select",
    required: false,
    filterable: false,
    options: [
      { value: "women", label: "Women" },
      { value: "men", label: "Men" },
      { value: "unisex", label: "Unisex" },
      { value: "girls", label: "Girls" },
      { value: "boys", label: "Boys" },
    ],
  },
];
/** "How the buyer gets it", asked for items (not property or jobs). */
const DELIVERY_METHODS_FIELD: AttributeField = {
  name: "delivery_methods",
  label: "How the buyer gets it",
  type: "checklist",
  required: false,
  filterable: false,
  options: [
    { value: "collect", label: "Collect" },
    { value: "meet_public", label: "Meet in a public place" },
    { value: "courier", label: "Courier" },
    { value: "seller_delivers", label: "I deliver" },
  ],
};
CATEGORIES.push(
  {
    value: "clothing_accessories",
    label: "Clothing & Accessories",
    icon: Shirt,
    description: "Clothing, shoes, bags and accessories",
    // Material and Dimensions are furniture details; Brand gets a clothing example.
    attributeFields: [
      ...sizeAndGenderFields,
      ...clothingFields
        .filter((field) => field.name !== "material" && field.name !== "dimensions")
        .map((field) =>
          field.name === "brand" ? { ...field, placeholder: "e.g. Nike, Woolworths" } : field
        ),
    ],
  },
  {
    value: "sports_hobbies",
    label: "Sports, Hobbies & Leisure",
    icon: Store,
    description: "Sports equipment, musical instruments, books and hobbies",
    attributeFields: [
      {
        name: "sub_category",
        label: "Item type",
        type: "select",
        required: false,
        options: formerHomeOptions.filter(
          (o) =>
            typeof o !== "string" &&
            ["sports_outdoor", "musical_instruments", "books_stationery"].includes(o.value)
        ),
      },
      ...sizeAndGenderFields,
      ...clothingFields,
    ],
  },
  {
    value: "other_items",
    label: "Other Items",
    icon: ShoppingBag,
    description: "Items that do not fit the categories above",
    attributeFields: clothingFields,
  }
);
if (homeSubcategory?.options)
  homeSubcategory.options = homeSubcategory.options.filter(
    (o) =>
      typeof o === "string" ||
      ![
        "clothing",
        "baby_kids",
        "sports_outdoor",
        "musical_instruments",
        "books_stationery",
        "other",
      ].includes(o.value)
  );
for (const c of CATEGORIES) {
  if (c.value === "home_lifestyle") {
    c.label = "Furniture & Home";
    const itemType = c.attributeFields.find((field) => field.name === "sub_category");
    if (itemType) itemType.label = "Item type";
  }
  const intent =
    c.value === "property"
      ? c.attributeFields.find((field) => field.name === "listing_intent")
      : undefined;
  if (intent) intent.label = "For sale or to rent?";
  if (c.value === "auto_parts") c.label = "Vehicle Parts & Accessories";
  // Rent is entered once, in the main price field (labelled Monthly rent).
  if (c.value === "property")
    c.attributeFields = c.attributeFields.filter((field) => field.name !== "monthly_rent_zar");
  // One delivery question: "How the buyer gets it" replaces "Delivery Available",
  // which older posts keep showing (no longer asked, so no longer a filter).
  if (c.value !== "property" && c.value !== "jobs_services")
    c.attributeFields = [
      ...c.attributeFields.map((field) =>
        field.name === "delivery_available"
          ? { ...field, formHidden: true, filterable: false as const }
          : field
      ),
      DELIVERY_METHODS_FIELD,
    ];
  if (c.value === "jobs_services") {
    c.label = "Jobs";
    c.description = "Advertise a vacancy. To offer services, create a business profile.";
    c.attributeFields = c.attributeFields.filter(
      (field) => !["salary_min", "salary_max"].includes(field.name)
    );
  }
}

/**
 * Get a category by its value.
 */
export function getCategory(value: ListingCategory): CategoryDefinition | undefined {
  return CATEGORIES.find((c) => c.value === value);
}

/** Marketplace areas that hold categorised content. */
export type ModerationArea = "MZANSI_MARKET" | "MZANSI_BUSINESS" | "PROMOTIONS_EVENTS";

/**
 * Returns true when `category` is a recognised category for the given area.
 *
 * - Mzansi Market listings must use a ListingCategory.
 * - Mzansi Business profiles must use a BusinessCategory.
 * - Tourism & Events promotions store a free-text `category` (inferred to a
 *   business category), so any non-empty value is accepted; only listings and
 *   businesses are strictly validated.
 */
export function isValidCategoryForArea(
  area: ModerationArea,
  category: string | null | undefined
): boolean {
  if (!category || !category.trim()) return false;
  const value = category.trim();
  if (area === "MZANSI_MARKET") return CATEGORIES.some((c) => c.value === value);
  if (area === "MZANSI_BUSINESS") return ALL_BUSINESS_CATEGORIES.some((c) => c.value === value);
  // PROMOTIONS_EVENTS: free-text category, always considered valid.
  return true;
}

/* ── Mzansi Business Categories (unified) ────────────────── */
export interface BusinessSubcategoryOption {
  value: string;
  label: string;
}

export interface BusinessCategoryDefinition {
  value: BusinessCategory;
  label: string;
  icon: LucideIcon;
  description: string;
  subcategories: BusinessSubcategoryOption[];
  serviceSuggestions: string[];
}

const LEGACY_BUSINESS_CATEGORIES: BusinessCategoryDefinition[] = [
  {
    value: "fashion_accessories",
    label: BUSINESS_CATEGORY_LABELS.fashion_accessories,
    icon: Shirt,
    description: "Clothing, shoes, jewelry, bags, accessories.",
    subcategories: [
      { value: "clothing_store", label: "Clothing Store" },
      { value: "shoe_store", label: "Shoe Store" },
      { value: "jewelry_watches", label: "Jewelry & Watches" },
      { value: "bags_luggage", label: "Bags & Luggage" },
      { value: "tailoring_alterations", label: "Tailoring & Alterations" },
      { value: "thrift_vintage", label: "Thrift / Vintage" },
      { value: "general_accessories", label: "General Accessories" },
    ],
    serviceSuggestions: [
      "Custom tailoring",
      "Alterations",
      "Personal styling",
      "Online orders",
      "Gift wrapping",
      "Layby",
    ],
  },
  {
    value: "electronics_tech",
    label: BUSINESS_CATEGORY_LABELS.electronics_tech,
    icon: Smartphone,
    description: "Mobile phones, computers, gaming, tech gadgets.",
    subcategories: [
      { value: "mobile_phone_shop", label: "Mobile Phone Shop" },
      { value: "computer_it", label: "Computer & IT Store" },
      { value: "gaming", label: "Gaming" },
      { value: "appliance_repair", label: "Appliance Repair" },
      { value: "audio_visual", label: "Audio & Visual" },
      { value: "general_electronics", label: "General Electronics" },
    ],
    serviceSuggestions: [
      "Phone repairs",
      "Screen replacement",
      "Data recovery",
      "Software installation",
      "Tech support",
      "Trade-ins",
    ],
  },
  {
    value: "groceries_essentials",
    label: BUSINESS_CATEGORY_LABELS.groceries_essentials,
    icon: ShoppingCart,
    description: "Supermarkets, convenience stores, specialty foods.",
    subcategories: [
      { value: "supermarket", label: "Supermarket" },
      { value: "spaza_convenience", label: "Spaza / Convenience Shop" },
      { value: "butchery", label: "Butchery" },
      { value: "bakery_retail", label: "Bakery (Retail)" },
      { value: "fruit_veg", label: "Fruit & Veg" },
      { value: "specialty_organic", label: "Specialty / Organic" },
      { value: "liquor_store", label: "Liquor Store" },
    ],
    serviceSuggestions: [
      "Home delivery",
      "Bulk orders",
      "Fresh produce",
      "Pre-packed meals",
      "Loyalty card",
      "Cash on delivery",
    ],
  },
  {
    value: "health_beauty",
    label: BUSINESS_CATEGORY_LABELS.health_beauty,
    icon: Sparkles,
    description: "Pharmacies, cosmetics, salons, spas, clinics.",
    subcategories: [
      { value: "doctor_medical", label: "Doctor / Medical Practice" },
      { value: "dentist", label: "Dentist" },
      { value: "optometrist", label: "Optometrist" },
      { value: "pharmacy", label: "Pharmacy / Chemist" },
      { value: "hair_salon_barber", label: "Hair Salon / Barbershop" },
      { value: "beauty_nail_salon", label: "Beauty & Nail Salon" },
      { value: "spa_wellness", label: "Spa & Wellness" },
      { value: "gym_fitness", label: "Gym / Fitness Studio" },
      { value: "physio_chiro", label: "Physiotherapy / Chiropractic" },
      { value: "traditional_healer", label: "Traditional Healer" },
      { value: "mental_health", label: "Mental Health / Counselling" },
    ],
    serviceSuggestions: [
      "Consultations",
      "Check-ups",
      "Haircut",
      "Braids",
      "Manicure",
      "Pedicure",
      "Facial",
      "Massage",
      "Waxing",
      "Medical aid accepted",
    ],
  },
  {
    value: "home_living",
    label: BUSINESS_CATEGORY_LABELS.home_living,
    icon: Sofa,
    description: "Furniture, appliances, interior decor, homeware.",
    subcategories: [
      { value: "furniture_store", label: "Furniture Store" },
      { value: "interior_decor", label: "Interior Decor" },
      { value: "hardware_diy", label: "Hardware / DIY" },
      { value: "garden_outdoor", label: "Garden & Outdoor" },
      { value: "appliance_store", label: "Appliance Store" },
      { value: "linen_homeware", label: "Linen & Homeware" },
    ],
    serviceSuggestions: [
      "Delivery",
      "Installation",
      "Custom orders",
      "Layby",
      "Interior design consultation",
    ],
  },
  {
    value: "food_dining",
    label: BUSINESS_CATEGORY_LABELS.food_dining,
    icon: Utensils,
    description: "Restaurants, cafés, fast food, bakeries, catering.",
    subcategories: [
      { value: "restaurant", label: "Restaurant" },
      { value: "cafe_coffee", label: "Café / Coffee Shop" },
      { value: "fast_food_takeaway", label: "Fast Food / Takeaway" },
      { value: "bakery_patisserie", label: "Bakery & Patisserie" },
      { value: "catering", label: "Catering" },
      { value: "food_truck", label: "Food Truck" },
      { value: "shisanyama_braai", label: "Shisanyama / Braai" },
      { value: "bar_lounge", label: "Bar / Lounge" },
    ],
    serviceSuggestions: [
      "Dine-in",
      "Takeaway",
      "Delivery",
      "Catering",
      "Functions",
      "Halal",
      "Vegan options",
      "Kids menu",
    ],
  },
  {
    value: "trade_maintenance",
    label: BUSINESS_CATEGORY_LABELS.trade_maintenance,
    icon: Wrench,
    description: "Plumbers, electricians, builders, cleaning, repairs.",
    subcategories: [
      { value: "plumber", label: "Plumber" },
      { value: "electrician", label: "Electrician" },
      { value: "builder_contractor", label: "Builder / Contractor" },
      { value: "painter", label: "Painter" },
      { value: "cleaning_service", label: "Cleaning Service" },
      { value: "locksmith", label: "Locksmith" },
      { value: "pest_control", label: "Pest Control" },
      { value: "handyman", label: "Handyman / General Repairs" },
      { value: "landscaping", label: "Landscaping / Garden Service" },
      { value: "hvac_aircon", label: "HVAC / Air Conditioning" },
    ],
    serviceSuggestions: [
      "Free quotes",
      "Emergency callouts",
      "Residential",
      "Commercial",
      "Renovations",
      "Maintenance contracts",
    ],
  },
  {
    value: "professional_services",
    label: BUSINESS_CATEGORY_LABELS.professional_services,
    icon: Briefcase,
    description: "Legal, accounting, marketing, IT, consulting.",
    subcategories: [
      { value: "attorney_legal", label: "Attorney / Legal" },
      { value: "accounting_bookkeeping", label: "Accounting / Bookkeeping" },
      { value: "marketing_advertising", label: "Marketing / Advertising" },
      { value: "it_software", label: "IT / Software" },
      { value: "hr_recruitment", label: "HR / Recruitment" },
      { value: "real_estate", label: "Real Estate Agent" },
      { value: "insurance_broker", label: "Insurance Broker" },
      { value: "financial_advisor", label: "Financial Advisor" },
      { value: "consulting_general", label: "Consulting (General)" },
      { value: "notary", label: "Notary / Commissioner of Oaths" },
    ],
    serviceSuggestions: [
      "Consultations",
      "Tax returns",
      "Contracts",
      "Compliance",
      "Business registration",
      "Virtual meetings",
    ],
  },
  {
    value: "education_training",
    label: BUSINESS_CATEGORY_LABELS.education_training,
    icon: GraduationCap,
    description: "Schools, tutoring, short courses, universities.",
    subcategories: [
      { value: "school", label: "School (Primary / Secondary)" },
      { value: "creche_daycare", label: "Crèche / Day Care" },
      { value: "tutoring", label: "Tutoring" },
      { value: "driving_school", label: "Driving School" },
      { value: "skills_training", label: "Short Courses / Skills Training" },
      { value: "college_university", label: "College / University" },
      { value: "music_art_school", label: "Music / Art School" },
    ],
    serviceSuggestions: [
      "Private lessons",
      "Group classes",
      "Online learning",
      "Certification",
      "After-school care",
      "Holiday programmes",
    ],
  },
  {
    value: "events_entertainment",
    label: BUSINESS_CATEGORY_LABELS.events_entertainment,
    icon: CalendarDays,
    description: "Events, concerts, markets, expos, entertainment.",
    subcategories: [
      { value: "event_planner", label: "Event Planner / Coordinator" },
      { value: "dj_live_music", label: "DJ / Live Music" },
      { value: "photographer_videographer", label: "Photographer / Videographer" },
      { value: "venue_hire", label: "Venue Hire" },
      { value: "decor_hiring", label: "Décor & Hiring" },
      { value: "kids_entertainment", label: "Kids Entertainment" },
      { value: "party_supplies", label: "Party Supplies" },
    ],
    serviceSuggestions: [
      "Weddings",
      "Corporate events",
      "Birthday parties",
      "Sound & lighting",
      "MC services",
      "Photo booth",
    ],
  },
  {
    value: "automotive_transport",
    label: BUSINESS_CATEGORY_LABELS.automotive_transport,
    icon: Car,
    description: "Mechanics, panel beaters, logistics, shuttles.",
    subcategories: [
      { value: "car_dealer_new", label: "Car Dealer (New)" },
      { value: "car_dealer_used", label: "Car Dealer (Used / Pre-Owned)" },
      { value: "mechanic_workshop", label: "Mechanic / Workshop" },
      { value: "panel_beater", label: "Panel Beater / Body Shop" },
      { value: "auto_electrician", label: "Auto Electrician" },
      { value: "tyre_shop", label: "Tyre Shop" },
      { value: "car_wash", label: "Car Wash" },
      { value: "car_audio_accessories", label: "Car Audio / Accessories" },
      { value: "towing_service", label: "Towing Service" },
      { value: "driving_school_auto", label: "Driving School" },
      { value: "courier_logistics", label: "Courier / Logistics" },
      { value: "shuttle_transport", label: "Shuttle / Transport Service" },
    ],
    serviceSuggestions: [
      "Engine repairs",
      "Brakes",
      "Suspension",
      "Oil change",
      "Wheel alignment",
      "Diagnostics",
      "Panel beating",
      "Spray painting",
    ],
  },
  {
    value: "general_other",
    label: BUSINESS_CATEGORY_LABELS.general_other,
    icon: Store,
    description: "General retail, notices, or other businesses.",
    subcategories: [
      { value: "general_retail", label: "General Retail" },
      { value: "community_notice", label: "Community Notice" },
      { value: "religious_org", label: "Religious Organisation" },
      { value: "ngo_npo", label: "NGO / NPO" },
      { value: "pet_services", label: "Pet Services" },
      { value: "funeral_services", label: "Funeral Services" },
      { value: "printing_signage", label: "Printing / Signage" },
      { value: "storage_warehousing", label: "Storage / Warehousing" },
      { value: "other", label: "Other" },
    ],
    serviceSuggestions: [],
  },
];

const movedActivities: Record<string, BusinessCategory> = {
  doctor_medical: "health_medical",
  dentist: "health_medical",
  optometrist: "health_medical",
  pharmacy: "health_medical",
  physio_chiro: "health_medical",
  traditional_healer: "health_medical",
  mental_health: "health_medical",
  hair_salon_barber: "beauty_personal",
  beauty_nail_salon: "beauty_personal",
  spa_wellness: "fitness_wellness",
  gym_fitness: "fitness_wellness",
  cleaning_service: "cleaning_garden",
  landscaping: "cleaning_garden",
  pest_control: "cleaning_garden",
  courier_logistics: "transport_storage",
  shuttle_transport: "transport_storage",
  storage_warehousing: "transport_storage",
  driving_school_auto: "education_training",
  printing_signage: "professional_services",
  pet_services: "pets_animals",
  religious_org: "community_personal",
  ngo_npo: "community_personal",
  funeral_services: "community_personal",
  bakery_retail: "food_dining",
};
const automotiveActivities = LEGACY_BUSINESS_CATEGORIES.find(
  (c) => c.value === "automotive_transport"
)!.subcategories;
for (const activity of automotiveActivities)
  movedActivities[activity.value] ??= "automotive_services";
const newCategoryKeys: BusinessCategory[] = [
  "health_medical",
  "beauty_personal",
  "fitness_wellness",
  "cleaning_garden",
  "automotive_services",
  "transport_storage",
  "pets_animals",
  "community_personal",
];
export const BUSINESS_CATEGORIES: BusinessCategoryDefinition[] = [
  ...LEGACY_BUSINESS_CATEGORIES.filter(
    (c) => !["health_beauty", "automotive_transport"].includes(c.value)
  ).map((c) => ({
    ...c,
    subcategories: c.subcategories.filter(
      (s) => !movedActivities[s.value] && s.value !== "community_notice"
    ),
  })),
  ...newCategoryKeys.map((value) => ({
    value,
    label: BUSINESS_CATEGORY_LABELS[value],
    icon: Store,
    description: "",
    subcategories: [] as BusinessSubcategoryOption[],
    serviceSuggestions: [] as string[],
  })),
];
for (const category of LEGACY_BUSINESS_CATEGORIES) {
  for (const activity of category.subcategories) {
    const destination = movedActivities[activity.value];
    if (
      !destination ||
      activity.value === "driving_school_auto" ||
      activity.value === "bakery_retail"
    )
      continue;
    BUSINESS_CATEGORIES.find((c) => c.value === destination)!.subcategories.push(activity);
  }
}
// Common activities for the categories introduced in the September 2026 reorganisation.
const addedActivities: Partial<Record<BusinessCategory, BusinessSubcategoryOption[]>> = {
  beauty_personal: [
    { value: "braiding_extensions", label: "Braiding / Hair Extensions" },
    { value: "makeup_artist", label: "Makeup Artist" },
    { value: "lashes_brows", label: "Lashes & Brows" },
  ],
  fitness_wellness: [
    { value: "personal_trainer", label: "Personal Trainer" },
    { value: "yoga_pilates", label: "Yoga / Pilates Studio" },
    { value: "massage_therapist", label: "Massage Therapist" },
  ],
  pets_animals: [
    { value: "vet_clinic", label: "Veterinary Clinic" },
    { value: "pet_grooming", label: "Pet Grooming" },
    { value: "pet_shop", label: "Pet Shop" },
    { value: "pet_boarding", label: "Boarding / Kennels" },
  ],
  transport_storage: [{ value: "removals_moving", label: "Removals / Moving" }],
  community_personal: [{ value: "home_based_care", label: "Home-Based Care" }],
};
for (const [value, activities] of Object.entries(addedActivities)) {
  BUSINESS_CATEGORIES.find((c) => c.value === value)?.subcategories.push(...(activities ?? []));
}
for (const category of BUSINESS_CATEGORIES)
  category.description = category.subcategories
    .map((s) => s.label)
    .slice(0, 4)
    .join(", ");
BUSINESS_CATEGORIES.sort((a, b) =>
  a.value === "general_other"
    ? 1
    : b.value === "general_other"
      ? -1
      : a.label.localeCompare(b.label)
);
export const ALL_BUSINESS_CATEGORIES = [
  ...BUSINESS_CATEGORIES,
  ...LEGACY_BUSINESS_CATEGORIES.filter(
    (c) => !BUSINESS_CATEGORIES.some((n) => n.value === c.value)
  ),
];
const BUSINESS_CATEGORY_SYNONYMS: Record<string, string> = {
  beauty_personal: "braids braiding weave wig nails haircut barber salon hairdresser makeup lashes",
  health_medical: "doctor gp clinic medical dentist chemist pharmacy nurse physio optician",
  fitness_wellness: "gym trainer yoga pilates spa massage boxing",
  cleaning_garden: "cleaner cleaning domestic garden gardener landscaping pest fumigation",
  transport_storage: "courier taxi shuttle delivery moving removals truck storage",
  automotive_services: "mechanic car dealer panel beater tyres fitment car wash towing",
  food_dining: "baking bakery cakes shisanyama braai takeaway kota catering",
  groceries_essentials: "spaza tuckshop supermarket groceries butchery fruit veg bottle store",
  trade_maintenance:
    "plumber electrician builder bricklayer tiler painter repairs handyman roofing",
  professional_services: "accountant lawyer attorney tax consultant printing marketing insurance",
  education_training: "tutor lessons creche daycare school driving",
  pets_animals: "vet pet dog cat grooming kennel",
  community_personal: "church ngo funeral burial undertaker care",
  events_entertainment: "dj photographer venue decor party planner",
  electronics_tech: "cellphone phone repair computer laptop",
  fashion_accessories: "clothes tailor shoes boutique",
  home_living: "furniture hardware decor",
};
export function businessCategoryMatches(
  category: BusinessCategoryDefinition,
  query: string
): boolean {
  return `${category.label} ${category.description} ${category.subcategories.map((s) => s.label).join(" ")} ${BUSINESS_CATEGORY_SYNONYMS[category.value] ?? ""}`
    .toLowerCase()
    .includes(query.trim().toLowerCase());
}
export function businessCategoryFilterValues(category: BusinessCategory): BusinessCategory[] {
  const legacy = LEGACY_BUSINESS_CATEGORIES.find((c) => c.value === category);
  return [
    ...new Set([
      category,
      ...(legacy?.subcategories
        .map((activity) => movedActivities[activity.value])
        .filter((value): value is BusinessCategory => Boolean(value)) ?? []),
    ]),
  ];
}

/* ── Tourism & Events Constants ──────────────────────────── */

export const TOURISM_SUBCATEGORIES: BusinessSubcategoryOption[] = [
  { value: "hotel_resort", label: "Hotel / Resort" },
  { value: "guest_house_bnb", label: "Guest House / B&B" },
  { value: "lodge_game_lodge", label: "Lodge / Game Lodge" },
  { value: "backpackers_hostel", label: "Backpackers / Hostel" },
  { value: "self_catering", label: "Self-Catering / Vacation Rental" },
  { value: "tour_operator", label: "Tour Operator" },
  { value: "travel_agency", label: "Travel Agency" },
  { value: "safari_wildlife", label: "Safari & Wildlife Experience" },
  { value: "adventure_activities", label: "Adventure Activities" },
  { value: "cultural_heritage", label: "Cultural & Heritage Site" },
  { value: "car_rental_tourism", label: "Car Rental (Tourism)" },
  { value: "campground_caravan", label: "Campground / Caravan Park" },
  { value: "spa_wellness_retreat", label: "Spa & Wellness Retreat" },
  { value: "tourist_attraction", label: "Tourist Attraction / Theme Park" },
];

/** The groups the tourism categories are listed under, on the posting form and in every filter. */
export const TOURISM_CATEGORY_GROUPS: { label: string; values: string[] }[] = [
  {
    label: "Accommodation",
    values: [
      "hotel_resort",
      "guest_house_bnb",
      "lodge_game_lodge",
      "backpackers_hostel",
      "self_catering",
      "campground_caravan",
    ],
  },
  {
    label: "Tours & Experiences",
    values: ["tour_operator", "safari_wildlife", "adventure_activities"],
  },
  { label: "Attractions", values: ["cultural_heritage", "tourist_attraction"] },
  { label: "Travel Services", values: ["travel_agency", "car_rental_tourism"] },
  { label: "Wellness Retreats", values: ["spa_wellness_retreat"] },
];

export const TOURISM_AMENITIES = [
  "Swimming pool",
  "Free Wi-Fi",
  "Parking",
  "Restaurant on-site",
  "Bar / Lounge",
  "Spa",
  "Gym / Fitness centre",
  "Laundry service",
  "Room service",
  "Conference facilities",
  "Braai / BBQ area",
  "Garden",
  "Airport shuttle",
  "Game drives",
  "Guided tours",
  "Kids activities",
  "Wheelchair accessible",
  "Pet-friendly",
] as const;

export const TOURISM_MEAL_OPTIONS = [
  "Breakfast included",
  "Half-board",
  "Full-board",
  "Self-catering",
  "À la carte restaurant",
] as const;

export const TOURISM_PRICE_RANGES = [
  { value: "budget", label: "Budget (under R500 / night)" },
  { value: "midrange", label: "Mid-range (R500 – R1 500 / night)" },
  { value: "premium", label: "Premium (R1 500 – R3 000 / night)" },
  { value: "luxury", label: "Luxury (R3 000+ / night)" },
] as const;

export const TOURISM_CANCELLATION_POLICIES = [
  { value: "free", label: "Free cancellation" },
  { value: "flexible", label: "Flexible" },
  { value: "moderate", label: "Moderate" },
  { value: "strict", label: "Strict" },
  { value: "non_refundable", label: "Non-refundable" },
] as const;

export const TOURISM_ACCOMMODATION_TYPES = [
  "Single room",
  "Double room",
  "Twin room",
  "Suite",
  "Family room",
  "Dormitory",
  "Self-catering unit",
  "Tent / Glamping",
] as const;

/* ── Category-specific tourism constants ──────────────────── */

export const TOURISM_TREATMENT_TYPES = [
  "Massage",
  "Facial",
  "Body Wrap",
  "Sauna / Steam",
  "Hot Spring / Thermal",
  "Aromatherapy",
  "Hydrotherapy",
  "Yoga / Meditation",
  "Detox Programme",
] as const;

export const TOURISM_ACTIVITY_TYPES: Record<string, readonly string[]> = {
  tour_operator: [
    "City Tours",
    "Wine Tours",
    "Historical Tours",
    "Township Tours",
    "Scenic Routes",
    "Culinary Tours",
    "Photography Tours",
    "Multi-day Packages",
  ],
  safari_wildlife: [
    "Big 5 Safari",
    "Bird Watching",
    "Bush Walks",
    "Night Drives",
    "Photographic Safari",
    "Marine Safari",
    "Horseback Safari",
    "Walking Safari",
  ],
  adventure_activities: [
    "Bungee Jumping",
    "Zip-lining",
    "Hiking / Trail Running",
    "Scuba Diving",
    "Snorkelling",
    "Kayaking / Canoeing",
    "Paragliding",
    "Rock Climbing",
    "Quad Biking",
    "White-water Rafting",
    "Shark Cage Diving",
    "Skydiving",
  ],
} as const;

export const TOURISM_TOUR_DURATIONS = [
  { value: "1_2_hours", label: "1 – 2 hours" },
  { value: "half_day", label: "Half day" },
  { value: "full_day", label: "Full day" },
  { value: "multi_day", label: "Multi-day" },
  { value: "custom", label: "Custom / Varies" },
] as const;

export const TOURISM_DIFFICULTY_LEVELS = [
  { value: "easy", label: "Easy" },
  { value: "moderate", label: "Moderate" },
  { value: "challenging", label: "Challenging" },
  { value: "expert", label: "Expert" },
] as const;

export const TOURISM_AGE_RESTRICTIONS = [
  { value: "all_ages", label: "All ages" },
  { value: "6_plus", label: "6+" },
  { value: "12_plus", label: "12+" },
  { value: "16_plus", label: "16+" },
  { value: "18_plus", label: "18+" },
] as const;

export const TOURISM_VISIT_DURATIONS = [
  { value: "under_1_hour", label: "Under 1 hour" },
  { value: "1_2_hours", label: "1 – 2 hours" },
  { value: "2_4_hours", label: "2 – 4 hours" },
  { value: "half_day", label: "Half day" },
  { value: "full_day", label: "Full day" },
] as const;

export const TOURISM_VEHICLE_TYPES = [
  "Sedan",
  "SUV",
  "4x4",
  "Van / Minibus",
  "Luxury",
  "Convertible",
  "Bakkie / Pickup",
] as const;

export const TOURISM_TRAVEL_SERVICES = [
  "Flight Booking",
  "Hotel Booking",
  "Package Tours",
  "Visa Assistance",
  "Travel Insurance",
  "Car Rental Arrangement",
  "Cruise Booking",
  "Airport Transfers",
] as const;

export const TOURISM_TRAVEL_SPECIALIZATIONS = [
  "Domestic Travel",
  "International Travel",
  "Corporate Travel",
  "Group Travel",
  "Luxury Travel",
  "Budget Travel",
  "Honeymoon & Romance",
  "Adventure Packages",
] as const;

/**
 * Maps each tourism subcategory to its field group.
 * A = Accommodation, B = Spa & Wellness, C = Tours & Safaris,
 * D = Travel Agency, E = Attractions & Sites, F = Car Rental
 */
export const TOURISM_SUBCATEGORY_FIELD_GROUPS: Record<string, string> = {
  hotel_resort: "A",
  guest_house_bnb: "A",
  lodge_game_lodge: "A",
  backpackers_hostel: "A",
  self_catering: "A",
  campground_caravan: "A",
  spa_wellness_retreat: "B",
  tour_operator: "C",
  safari_wildlife: "C",
  adventure_activities: "C",
  travel_agency: "D",
  cultural_heritage: "E",
  tourist_attraction: "E",
  car_rental_tourism: "F",
};

export const EVENT_TYPES = [
  { value: "festival_concert", label: "Festival / Concert" },
  { value: "conference_seminar", label: "Conference / Seminar" },
  { value: "market_expo", label: "Market / Expo / Fair" },
  { value: "sports_event", label: "Sports Event" },
  { value: "cultural_heritage", label: "Cultural Event / Heritage Day" },
  { value: "food_wine", label: "Food & Wine Event" },
  { value: "outdoor_adventure", label: "Outdoor / Adventure" },
  { value: "workshop_masterclass", label: "Workshop / Masterclass" },
  { value: "charity_fundraiser", label: "Charity / Fundraiser" },
  { value: "community_gathering", label: "Community Gathering" },
  { value: "comedy_theatre", label: "Comedy / Theatre / Show" },
  { value: "kids_family", label: "Kids / Family Event" },
  { value: "nightlife_party", label: "Nightlife / Party" },
] as const;

export const EVENT_AGE_RESTRICTIONS = [
  { value: "all_ages", label: "All ages" },
  { value: "12_plus", label: "12+" },
  { value: "16_plus", label: "16+" },
  { value: "18_plus", label: "18+" },
  { value: "21_plus", label: "21+" },
] as const;

export const EVENT_ACCESSIBILITY_OPTIONS = [
  "Wheelchair accessible",
  "Sign language interpreter",
  "Hearing loop",
  "Accessible parking",
  "Accessible restrooms",
] as const;

export interface BusinessTypeOption {
  value: BusinessType;
  label: string;
  icon: LucideIcon;
  description: string;
}

export const BUSINESS_TYPE_OPTIONS: BusinessTypeOption[] = [
  {
    value: "mall_store",
    label: "Mall Store",
    icon: ShoppingBag,
    description: "A shop located inside a shopping mall or centre.",
  },
  {
    value: "standalone_shop",
    label: "Own Premises",
    icon: Store,
    description: "A shop, office, practice, studio, or workshop with its own physical location.",
  },
  {
    value: "home_business",
    label: "Home Business",
    icon: Home,
    description: "A business operating from a residential address.",
  },
  {
    value: "mobile_service",
    label: "Mobile Service",
    icon: MapPin,
    description: "A service provider that travels to clients (plumber, electrician, etc.).",
  },
  {
    value: "online_only",
    label: "Online Only",
    icon: Globe,
    description: "A business with no physical storefront — online or social media only.",
  },
  {
    value: "market_stall",
    label: "Market Stall",
    icon: Building2,
    description: "A stall at a flea market, farmers market, or community market.",
  },
];

const EVENT_PROMPTS: Record<string, [string, string]> = {
  festival_concert: ["Performers and set times", "ticket"],
  conference_seminar: ["Speakers and agenda", "delegate"],
  market_expo: ["Stalls and exhibitors", "visitor"],
  sports_event: ["Teams, races and start times", "entry"],
  cultural_heritage: ["Performances and programme", "ticket"],
  food_wine: ["Menu and tastings", "guest"],
  outdoor_adventure: ["Route and activities", "participant"],
  workshop_masterclass: ["Facilitators and skills covered", "seat"],
  charity_fundraiser: ["Cause and fundraising activities", "ticket"],
  community_gathering: ["Activities and programme", "guest"],
  comedy_theatre: ["Cast and show times", "ticket"],
  kids_family: ["Family activities", "ticket"],
  nightlife_party: ["DJs and set times", "ticket"],
};
export function eventPrompts(key: string) {
  const [programme, unit] = EVENT_PROMPTS[key] ?? ["Programme highlights", "ticket"];
  return { programme, unit };
}
