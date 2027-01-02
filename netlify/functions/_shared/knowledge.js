/**
 * knowledge.js - the RKS Mystery World knowledge base used by the AI assistant.
 *
 * This lives on the SERVER so it can never be edited by a visitor and so the
 * browser bundle stays small. It is plain data - no secrets.
 */

export const SITE_INFO = {
  name: "RKS Mystery World",
  tagline: "Where Every Mystery Has a Story",
  founded: "2024",
  location: "Chennai, India",
  founder: "Rajesh.RT",
  mission:
    "To collect, document, investigate and present mysterious stories from around the world while clearly separating documented fact, eyewitness account, legend and speculation.",
  vision:
    "To build a digital archive where curious minds can explore the unexplained, discuss theories, discover forgotten stories and investigate mysteries that continue to challenge our understanding.",
  sections: [
    {
      id: "home",
      path: "/",
      title: "Home",
      summary:
        "Landing page with the archive overview, the three archive sections and the live investigation assistant.",
    },
    {
      id: "about",
      path: "/about",
      title: "About Us",
      summary:
        "Who runs the archive, the mission and vision, and the investigators behind the case files.",
    },
    {
      id: "unsolved",
      path: "/unsolved",
      title: "Unsolved Mysteries",
      summary:
        "Unexplained disappearances, unidentified events, mysterious discoveries and investigations that remain unresolved. No definitive answers.",
    },
    {
      id: "paranormal",
      path: "/paranormal",
      title: "Paranormal Files",
      summary:
        "Reported supernatural encounters, haunted locations, unexplained voices, strange sightings and paranormal investigations - documented accounts of extraordinary experiences.",
    },
    {
      id: "darkarchives",
      path: "/dark-archives",
      title: "Dark Archives",
      summary:
        "Forgotten legends, mysterious historical events, ancient secrets and strange documents preserved through time.",
    },
    {
      id: "articles",
      path: "/articles",
      title: "Case Files",
      summary:
        "Every case file in the archive. Each one is searchable and filterable by section, status and tag, and every file has a case reference, status, location, filing date and tags.",
    },
  ],
  cases: [
    {
      ref: "RKS-001",
      slug: "blackwood-house",
      title: "The Vanishing at Blackwood House: A Case With No Explanation",
      section: "Unsolved Mysteries",
      status: "Unsolved",
      tags: ["Disappearance", "Family", "Rural", "No Evidence", "Cold Case"],
      summary:
        "An entire family disappeared from their home without a trace. No signs of struggle, no belongings taken, and no clues left behind.",
      body:
        "In 1953 the Blackwood family of four vanished from an isolated rural house. There was no forced entry, no missing money, no note, and the doors were still locked from the inside. Every item in the house was exactly where it had been left. The case remains open.",
    },
    {
      ref: "RKS-002",
      slug: "photograph",
      title: "The Photograph That Should Not Exist",
      section: "Paranormal Files",
      status: "Open",
      tags: ["Photographic", "Witness", "Analysis", "Archive"],
      summary:
        "A photograph taken in an empty room shows a figure that no one remembers being there. Analysis confirms no tampering, but the identity remains unknown.",
      body:
        "A single print taken in a room that was empty at the time contains a second figure. Negative analysis found no manipulation or composite work, and no one present can account for the person in the frame. The figure has never been identified.",
    },
    {
      ref: "RKS-003",
      slug: "midnight-broadcast",
      title: "The Midnight Broadcast: Who Was Sending the Signal?",
      section: "Unsolved Mysteries",
      status: "Unsolved",
      tags: ["Signal", "Radio", "Grid Reference", "Transmitter"],
      summary:
        "For three nights, a mysterious radio signal broadcast coordinates and cryptic messages. The source was never identified, and the meaning remains unknown.",
      body:
        "Between 03:11 and 03:19 on three consecutive nights a transmission carried a grid reference, a date and a line of instructions. Direction-finding crews could not get a fix on the source, and the transmitter was never recovered.",
    },
    {
      ref: "RKS-004",
      slug: "the-room",
      title: "The Room Nobody Was Supposed to Enter",
      section: "Dark Archives",
      status: "Debunked",
      tags: ["Sealed Room", "Hotel", "Legend", "Testimony", "Demolished"],
      summary:
        "Local legend speaks of a sealed room in an old hotel. Those who entered reported impossible experiences, and the room was permanently closed.",
      body:
        "The sealed room at the Bellweather Arms was bricked up in the 1970s and the hotel was demolished in the 1990s. Later analysis of the surviving testimony showed the 'impossible' experiences were consistent with disorientation, draughts and low light. The archive lists this case as Debunked - but the legend outlived the building.",
    },
    {
      ref: "RKS-005",
      slug: "seven-mysteries",
      title: "Seven Unsolved Mysteries That Still Have No Answer",
      section: "Unsolved Mysteries",
      status: "Open",
      tags: ["Roundup", "Disappearance", "Signal", "Collective"],
      summary:
        "A comprehensive overview of seven of the most compelling unsolved cases from around the world, each with its own unique characteristics and unanswered questions.",
      body:
        "A round-up format covering seven separate investigations in one file, each with its own timeline, witness testimony and the leading explanations that have failed to close the case.",
    },
    {
      ref: "RKS-006",
      slug: "abandoned-village",
      title: "The Abandoned Village Where Everyone Disappeared",
      section: "Unsolved Mysteries",
      status: "Unsolved",
      tags: ["Mass Disappearance", "Village", "Cold Case", "Empty Village"],
      summary:
        "An entire village of 200 people vanished overnight. Food was left on tables, cars were abandoned, and not a single person was ever found.",
      body:
        "Kettleby Hollow emptied in a single night in 1957. Breakfast was still on the tables, the cars were still parked, and no one has been found since. It remains one of the largest mass-disappearance cases on record.",
    },
  ],
};

export const STATUS_MEANING = {
  open:
    "Open - the investigation is still active. New evidence could still change the outcome.",
  unsolved:
    "Unsolved - the case has no confirmed explanation. The archive keeps it open because credible leads remain.",
  debunked:
    "Debunked - the popular explanation was checked and does not hold up, or the phenomenon was traced to ordinary causes. The legend may still be alive locally.",
  fictional:
    "Fictional - the case file is an invented story written for the archive. It is not a real documented event; the people, places and records do not exist.",
};

export const DISCLAIMER =
  "RKS Mystery World documents reported and remembered events. Case files separate documented facts, eyewitness accounts, legend and speculation. Stories may be fictionalised composites or retellings; treat nothing here as verified fact.";
