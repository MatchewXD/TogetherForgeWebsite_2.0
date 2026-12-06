import { LEGAL_PUBLISH_DATE } from '../../constants/legal';

/** Community Guidelines — exact product text for rendering */
export const guidelinesMeta = {
  title: 'Together Forge Community Guidelines',
  shortTitle: 'Community Guidelines',
  path: '/guidelines',
  lastUpdated: LEGAL_PUBLISH_DATE,
};

export const guidelinesSections = [
  {
    body: [
      'These guidelines exist so everyone can contribute, learn, and build games together in a respectful environment. They apply to the website, Discord, Showcase, Ideas, comments, and any other Together Forge space.',
    ],
  },
  {
    heading: 'Expected behavior',
    list: [
      'Be respectful and constructive, even when you disagree.',
      'Give credit where credit is due.',
      'Assume good intent, especially with volunteers and new contributors.',
      'Keep feedback focused on the work, not the person.',
      'Help create a space where people of different skill levels feel welcome to participate.',
      'Judge ideas and contributions on their merits for the project, not on the identity, background, or personal beliefs of the person who offered them.',
    ],
  },
  {
    heading: 'Prohibited behavior',
    list: [
      'Harassment, bullying, threats, or personal attacks.',
      'Hate speech, discrimination, or content that targets people based on identity.',
      'Sexual content involving minors, or any sexual content that is non-consensual or exploitative.',
      'Doxxing, sharing private information, or encouraging others to do so.',
      'Spam, repeated self-promotion that does not contribute value, or flooding channels/pages.',
      'Impersonating staff, moderators, or other users.',
      'Attempting to circumvent bans, mutes, or other moderation actions.',
      'Uploading malicious files, links, or code intended to harm others or the platform.',
      'Using the platform primarily to advertise external commercial products or services without permission.',
      'Using accusations about a person’s character, morality, or identity as a substitute for discussing the actual merits of an idea or piece of work.',
      'Demanding that others change their language, creative choices, or ideas to conform to external social or political standards that are unrelated to the needs of the game or the published rules of Together Forge.',
      'Treating disagreement with a particular viewpoint as evidence of bad character or as grounds for exclusion.',
      'Attempting to impose ideological litmus tests or requiring agreement with any specific political or social viewpoint as a condition of participation.',
    ],
  },
  {
    heading: 'Content and discussion standards',
    list: [
      'Ideas, Showcase entries, and comments should be relevant to game development, collaboration, design, or the stated mission of Together Forge.',
      'Critique should address the substance of the work or idea. Personal labels and character judgments are not a substitute for substantive feedback.',
      'Do not post content you do not have the rights to share.',
      'Keep political and highly charged non-game topics out of official project spaces unless they are directly and necessarily relevant to a specific game idea under discussion.',
    ],
  },
  {
    heading: 'Moderation',
    body: ['Moderators and staff may:'],
    list: [
      'Remove or hide content that breaks these guidelines.',
      'Issue warnings.',
      'Temporarily or permanently restrict accounts.',
      'Ban users when necessary to protect the community and the focus of the project.',
    ],
    bodyAfter: [
      'Moderation decisions will be based on these published guidelines and on observable behavior and content. Moderation will not be used to enforce ideological conformity or to punish people for holding or expressing lawful viewpoints.',
      'If you believe a moderation action was made in error, use Report a concern. That form is private. Reports about moderators go to the founder.',
    ],
  },
  {
    heading: 'Reporting',
    body: [
      'If you see something that violates these guidelines, use Report a concern for community or moderation issues, including reports about a moderator. Use Contact or Report a bug for site or account problems. Do not engage in public call-outs that escalate conflict or attempt to organize pile-ons.',
      'Retaliation against someone for a good-faith report is a serious violation of these guidelines.',
      'These guidelines may be updated. Continued use of Together Forge after changes means you accept the updated version.',
    ],
  },
];
