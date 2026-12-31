//! Edition-neutral reusable definitions. Credentials, ownership and current HP live elsewhere.
use serde::{Deserialize, Serialize};
use ts_rs::TS;

mod examples;
mod library;
pub use examples::typescript_examples;
pub use library::*;

pub const PROFILE_VERSION: u32 = 1;
pub const MAX_PROFILE_BYTES: usize = 32 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum ProfileKind {
    Player,
    Enemy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum TokenEmblem {
    Hawk,
    Stag,
    Wolf,
    Serpent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum AbilityKind {
    Melee,
    Ranged,
    Spell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum DamageKind {
    Acid,
    Bludgeoning,
    Cold,
    Fire,
    Force,
    Lightning,
    Necrotic,
    Piercing,
    Poison,
    Psychic,
    Radiant,
    Slashing,
    Thunder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProfileAbility {
    pub name: String,
    pub kind: AbilityKind,
    pub range_ft: u16,
    pub attack_bonus: i16,
    pub dice_count: u8,
    pub die_sides: u8,
    pub damage_bonus: i16,
    pub damage_type: DamageKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Speeds {
    pub walk: u16,
    pub fly: u16,
    pub swim: u16,
    pub climb: u16,
    pub burrow: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Modifiers {
    pub str: i16,
    pub dex: i16,
    pub con: i16,
    pub int: i16,
    pub wis: i16,
    pub cha: i16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CharacterProfile {
    pub schema_version: u32,
    pub name: String,
    pub kind: ProfileKind,
    pub emblem: TokenEmblem,
    pub size_cells: u8,
    pub armor_class: u16,
    pub max_hp: u32,
    pub speeds: Speeds,
    pub modifiers: Modifiers,
    pub abilities: Vec<ProfileAbility>,
    pub resistances: Vec<DamageKind>,
    #[serde(default)]
    pub vulnerabilities: Vec<DamageKind>,
    #[serde(default)]
    pub immunities: Vec<DamageKind>,
    pub notes: String,
    pub aurora: String,
    pub obsidian: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProfileError {
    TooLarge,
    Format,
    Version,
    Name,
    Stats,
    Movement,
    Abilities,
    Resistances,
    Notes,
    Reference,
}

impl ProfileError {
    pub fn message(self) -> &'static str {
        match self {
            Self::TooLarge => "Profile exceeds 32 KiB.",
            Self::Format => "Check the profile fields and value types.",
            Self::Version => "Unsupported profile version.",
            Self::Name => "Use 1–80 printable characters for the name.",
            Self::Stats => "Check armor class, maximum HP, footprint and modifiers.",
            Self::Movement => "Each speed must be 0–1000 feet.",
            Self::Abilities => "Check ability names, bonuses, ranges and damage dice.",
            Self::Resistances => "Choose each damage type only once per defense list.",
            Self::Notes => "Notes allow up to 2,000 characters and line breaks.",
            Self::Reference => "Use a short reference label without a path or URL.",
        }
    }
}

fn label(s: &str, limit: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= limit && !s.chars().any(char::is_control)
}

/// The constructor is private so persistence only accepts checked profiles.
#[derive(Debug)]
pub struct CheckedProfile(CharacterProfile);

impl CheckedProfile {
    pub fn document(&self) -> &CharacterProfile {
        &self.0
    }
    pub fn into_document(self) -> CharacterProfile {
        self.0
    }
}

pub fn parse_profile(bytes: &[u8]) -> Result<CheckedProfile, ProfileError> {
    use ProfileError::*;
    if bytes.len() > MAX_PROFILE_BYTES {
        return Err(TooLarge);
    }
    let mut p: CharacterProfile = serde_json::from_slice(bytes).map_err(|_| Format)?;
    if p.schema_version != PROFILE_VERSION {
        return Err(Version);
    }
    if !label(&p.name, 80) {
        return Err(Name);
    }
    p.name = p.name.trim().to_owned();
    let m = &p.modifiers;
    if !(1..=4).contains(&p.size_cells)
        || !(1..=100).contains(&p.armor_class)
        || !(1..=99999).contains(&p.max_hp)
        || [m.str, m.dex, m.con, m.int, m.wis, m.cha]
            .iter()
            .any(|x| !(-30..=30).contains(x))
    {
        return Err(Stats);
    }
    let s = &p.speeds;
    if [s.walk, s.fly, s.swim, s.climb, s.burrow]
        .iter()
        .any(|&v| v > 1000)
    {
        return Err(Movement);
    }
    if p.abilities.len() > 16 {
        return Err(Abilities);
    }
    for a in &mut p.abilities {
        if !label(&a.name, 60)
            || a.range_ft > 2000
            || !(-100..=100).contains(&a.attack_bonus)
            || !(-100..=100).contains(&a.damage_bonus)
            || !(1..=100).contains(&a.dice_count)
            || !matches!(a.die_sides, 4 | 6 | 8 | 10 | 12 | 20 | 100)
        {
            return Err(Abilities);
        }
        a.name = a.name.trim().to_owned();
    }
    for list in [&p.resistances, &p.vulnerabilities, &p.immunities] {
        let mut kinds = std::collections::HashSet::new();
        if list.iter().any(|k| !kinds.insert(k)) {
            return Err(Resistances);
        }
    }
    if p.notes.chars().count() > 2000 || p.notes.chars().any(|c| c.is_control() && c != '\n') {
        return Err(Notes);
    }
    for value in [&mut p.aurora, &mut p.obsidian] {
        if !value.is_empty()
            && (!label(value, 120) || value.contains(['/', '\\', ':']) || value.contains(".."))
        {
            return Err(Reference);
        }
        *value = value.trim().to_owned();
    }
    Ok(CheckedProfile(p))
}

pub(crate) fn declarations() -> String {
    let mut out = format!("export const PROFILE_VERSION = {PROFILE_VERSION} as const;\nexport const MAX_PROFILE_BYTES = {MAX_PROFILE_BYTES} as const;\n");
    for d in [
        ProfileKind::decl(),
        TokenEmblem::decl(),
        AbilityKind::decl(),
        DamageKind::decl(),
        ProfileAbility::decl(),
        Speeds::decl(),
        Modifiers::decl(),
        CharacterProfile::decl(),
        ProfileId::decl(),
        ProfileOwner::decl(),
        SavedProfile::decl(),
        ProfileSummary::decl(),
        ProfilePage::decl(),
        PracticeId::decl(),
        FighterId::decl(),
        StartPractice::decl(),
        PracticeDamage::decl(),
        FighterView::decl(),
        PracticeView::decl(),
    ] {
        out.push_str(&format!("export {d}\n"));
    }
    out
}
