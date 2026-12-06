import type { GameId } from "./catalog";

export type RuleId = GameId | "daily-court";

export type RuleGuide = {
  goal: string;
  sections: readonly {
    heading: string;
    paragraphs?: readonly string[];
    bullets?: readonly string[];
  }[];
};

export const guides: Record<RuleId, RuleGuide> = {
  pool: {
    goal: "Clear your group and call the 8-ball pocket, or legally pocket the 9-ball.",
    sections: [
      { heading: "Taking a shot", paragraphs: [
        "Tap the felt to aim, or use the aim controls. Choose power, then shoot. Pocket an eligible ball to keep your turn. A scratch, no contact, hitting the wrong ball first, or no rail after contact without a pocket is a foul. The next player can place the cue ball on clear felt.",
      ] },
      { heading: "8-ball and 9-ball", bullets: [
        "In 8-ball, after the break a legal pocket can assign solids and stripes. Clear your group, then call a pocket for the 8. Pocketing the 8 early, in the wrong pocket, or on a foul loses the rack.",
        "In 9-ball, hit the lowest remaining number first. A legal combination can win by pocketing the 9. On a foul the 9 returns to the table if pocketed.",
        "Play solo for practice, or share two to four seats. Players alternate between the two sides in shared play. These are Jade Court house rules.",
      ] },
    ],
  },
  craps: {
    goal: "Finish with the largest stack after 12 rounds. Play chips have no cash value.",
    sections: [
      { heading: "Choose your line", paragraphs: [
        "Each seat starts with 100 play chips. Choose Pass, Don’t Pass, or sit out when it’s your turn. Once everyone decides, any seated player can roll for the shooter. Only the server determines the two dice.",
      ] },
      { heading: "Come-out and point", bullets: [
        "On the come-out, 7 or 11 wins Pass, 2 or 3 wins Don’t Pass, and 12 loses Pass but pushes Don’t Pass (returns the stake). Any other total becomes the point.",
        "After a point is set, rolling it again wins Pass; rolling 7 first wins Don’t Pass and moves the shooter. Other rolls leave the point and line commitments in play. A win returns the stake plus the same number of play chips.",
        "This table uses only the two line choices. There are no odds, side bets, buy-ins, or payments. Tied leaders share the win.",
      ] },
    ],
  },
  mahjong: {
    goal: "Complete a winning hand (Hu), on your own draw or by claiming another player's tile. Points from each hand add to your match total.",
    sections: [
      {
        heading: "The deal and your turn",
        paragraphs: [
          "Play with numbered dots, bamboo and characters, 1 through 9, with four copies of each. There are no honor tiles. The first dealer at a new table is picked at random and starts with 14 tiles; everyone else gets 13.",
          "The dealer plays first. Normally the next player draws automatically. Tap a tile in your rack, then confirm the discard. On a keyboard, use Left and Right to move along the rack and Enter or Space to select a tile.",
        ],
        bullets: [
          "Cha makes a run in one suit: if the player just before you discards a 3 of bamboo, you can use your 1 and 2 of bamboo. Peng uses two copies in your rack to claim a third from any player. After Cha or Peng, discard without taking a normal draw.",
          "Hu outranks Peng and Kong; those outrank Cha. Ties between non-winning claims go to the closest player in turn order. More than one player can win on the same discard. Pass on a legal Hu and you cannot catch that face again until you draw.",
        ],
      },
      {
        heading: "What counts as Hu",
        paragraphs: [
          "An ordinary hand has four sets and a matching pair of 2s, 5s or 8s. A set is a run in one suit, three identical tiles, or a declared Kong. This is not the only winning shape: seven pairs and hands made entirely of 2s, 5s and 8s can also win. All triplets, a valid one-suit hand, or four exposed sets can use a pair of another rank.",
          "Before the first discard, you may be offered opening points for four of a kind, no 2s/5s/8s, a missing suit or two different triplets. Reveal to earn the award at settlement, even if the hand draws. Play continues after the reveal.",
        ],
      },
      {
        heading: "Kongs and table variants",
        bullets: [
          "A Kong uses four identical tiles. Claim a fourth from a discard, declare four concealed copies, or add a fourth tile to an exposed Peng. Other players may rob the added tile for Hu; they cannot rob a concealed Kong.",
          "Supplement (Bu) takes one tile from the tail. Roll for Kong (Gang) is offered only if the resulting hand is ready to win with one more tile. A rolled Kong locks the hand: later draws must be discarded unless they win.",
          "New tables default to Two-tile Kong with up to two scoring birds. Count stacks from the tail using the sum of the two dice; if too short, use the lower die, then the tail stack itself. Take up to two tiles from that one stack. Test each separately: choose one for Hu or discard the batch. Opponents may claim only Hu, at most one replacement each.",
          "The current default lets you declare a concealed Kong immediately after Cha or Peng. The original Two-tile Kong table requires a draw first. Both versions let you add a previously held fourth tile to a Peng on a later drawn turn. Two Birds and One bird (classic) use a single rolled replacement and require the newly drawn tile for an added Kong. A saved table keeps its rules.",
        ],
      },
      {
        heading: "Last tile and points",
        bullets: [
          "When the final live tile comes up for a normal draw, players are offered it in order. Four passes draw the hand. If you take it, win with it or discard that exact tile; only Hu may claim it.",
          "All opponents pay on a self-draw; only the source pays each winner on a discard or rob. Before birds, a plain win is 1 point per payer; big patterns add at 3 points each on a self-draw or 6 on a catch. Add 1 per unit if the dealer pays or wins that payment. Winning on a rolled replacement adds one big unit; winning on a Bu replacement does not.",
          "Birds are separate scoring reveals from the remaining wall after Hu. Starting with the dealer at rank 1, count around the four seats (so 1, 5 and 9 hit the dealer). A bird on the payer or winner doubles that payment; two hits make it triple, not quadruple. On a win with the offered last tile, that tile itself is the only bird. Draws reveal none.",
          "A match lasts one or four hands, including draws. A sole winner deals next; if several players win together, the source deals next. On a draw, the dealer stays unless the last tile was offered: the seat that took it deals, or the first seat offered it if all four passed.",
        ],
      },
    ],
  },
  chess: {
    goal: "Checkmate the opposing king: put it in check so no legal move can save it.",
    sections: [
      {
        heading: "Move a piece",
        paragraphs: [
          "White opens from the standard starting position. Select your piece, then a highlighted destination. Use the arrow keys to navigate, and Enter or Space to choose. You may not leave your own king in check.",
        ],
        bullets: [
          "Rooks move on ranks and files, bishops on diagonals, and queens do both. They cannot jump over a piece. The king moves one square in any direction; the knight jumps in an L, two squares one way and one across.",
          "A pawn advances one square, or two from its starting square if both are clear. It captures one square diagonally forward instead.",
        ],
      },
      {
        heading: "Special moves",
        bullets: [
          "Castle by selecting the king's two-square move toward its original rook. Neither piece may have moved, the path must be clear, and the king cannot start in check or cross or land on an attacked square.",
          "If an enemy pawn moves two squares and lands next to yours, you may capture it en passant by moving diagonally onto the square it passed through. This is only available as your immediate reply.",
          "When a pawn reaches the far rank, choose a queen, rook, bishop or knight.",
        ],
      },
      {
        heading: "End of the game",
        paragraphs: [
          "No legal moves while in check means checkmate. No legal moves without check is stalemate and a draw. Jade Court also draws automatically for insufficient material, a third occurrence of the same position with the same move rights, or 50 moves by each side with no pawn move or capture. Checkmate takes precedence.",
        ],
      },
    ],
  },
  go: {
    goal: "Surround more of the board than your opponent. Under Chinese area scoring, both stones on the board and enclosed empty points count.",
    sections: [
      {
        heading: "Place and capture",
        paragraphs: [
          "Choose an empty 9×9 or 19×19 board. Black goes first. Tap a legal empty intersection to place one stone, or choose Pass. With the board focused, use arrows to move and Enter or Space to place.",
          "Stones touching along a line (not diagonally) form a group. An adjacent empty intersection is a liberty. If your stone fills an opposing group's last liberty, that group comes off first. Your own group must still have a liberty afterward. A placement may not repeat any previous board arrangement, even in a long cycle.",
        ],
      },
      {
        heading: "When to pass",
        paragraphs: [
          "Two consecutive passes end the game. If you disagree about whether a group is dead, capture it on the board before both players pass. There is no later step to mark or remove dead stones.",
          "Count one point for each stone still on the board, and one for each empty point in a region bordered only by your color. Shared empty regions and captured stones add nothing. White receives 7.5 extra points (komi) on either board; the higher score wins.",
        ],
      },
    ],
  },
  reversi: {
    goal: "Finish with more discs of your color than your opponent.",
    sections: [
      {
        heading: "Outflank a line",
        paragraphs: [
          "The 8×8 board starts with four discs in the center, two of each color on opposite corners of that small square. Black moves first. Tap a highlighted empty square to place a disc, or navigate with arrows and choose with Enter or Space.",
          "Your new disc must trap at least one opponent disc between itself and another of your discs in a straight line. For example, place Black where the line then reads Black, White, White, Black: both White discs flip. A gap breaks the line. Check all eight directions, including diagonals, and flip every trapped run.",
        ],
      },
      {
        heading: "Pass and count",
        paragraphs: [
          "You must place if a legal move exists. If only your opponent can place, you must pass. When neither player can move, even if empty squares remain, count the discs on the board. The bigger count wins; equal counts draw.",
        ],
      },
    ],
  },
  checkers: {
    goal: "Leave your opponent with no legal move, either by taking all their checkers or blocking the ones that remain.",
    sections: [
      {
        heading: "Steps and compulsory jumps",
        paragraphs: [
          "This is English Checkers on the dark squares of an 8×8 board. Each player starts with 12 pieces. Select one of yours and a highlighted landing square. Use taps or clicks, or move focus with the arrows and choose with Enter or Space.",
        ],
        bullets: [
          "An uncrowned piece steps one square diagonally forward. To capture, jump an adjacent enemy diagonally forward into the empty square behind it. If any of your pieces can capture, you must jump instead of stepping.",
          "Keep jumping with the same piece as long as that branch has a capture. You can choose any complete branch, not necessarily the longest. If two chains share a destination, choose the chain you want.",
          "Reach the far row to become a king, ending your turn even if the new king could jump. Kings step one square or jump one opponent at a time, forward or backward; they do not fly across the board.",
        ],
      },
      {
        heading: "Jade Court draws",
        paragraphs: [
          "A third occurrence of the same board with the same side to move draws automatically, as do 40 moves per side with no capture or uncrowned piece advancing. A player with no legal move loses.",
        ],
      },
    ],
  },
  "chinese-checkers": {
    goal: "Be the first to move all ten of your pegs into the point of the star opposite your starting camp.",
    sections: [
      {
        heading: "Set up the star",
        paragraphs: [
          "Two players start opposite each other; three use alternating camps; four use two opposite pairs; six fill the star. There is no five-player setup.",
        ],
      },
      {
        heading: "Step or hop",
        paragraphs: [
          "Choose one peg and a highlighted destination. You can step into a neighboring hole or hop over an adjacent peg of any color into the empty hole directly beyond it. Chain as many hops as you like with that same peg. A step cannot be part of a chain, and hopped pegs stay on the board.",
          "Tap the peg and its destination, or use arrows and Enter or Space. A multi-hop destination plays the whole shown chain.",
        ],
        bullets: [
          "You may hop through another camp, even an unused one, but may not stop there. A peg inside its goal camp cannot leave it. There are no swaps.",
          "If you have no move, pass. If everyone must pass in succession, the game is drawn. Filling your goal camp ends the game immediately.",
        ],
      },
    ],
  },
  xiangqi: {
    goal: "Trap the opposing general. Unlike in Chess, being unable to move is a loss even if the general is not in check.",
    sections: [
      {
        heading: "Play across the river",
        paragraphs: [
          "Red opens from the bottom. Pieces stand on intersections of the 9-column, 10-row board. Tap a piece and a highlighted destination, or use arrows and Enter or Space. No move can leave your general in check or leave both generals facing on a file with nothing between them.",
        ],
        bullets: [
          "The general takes one straight step and the advisor one diagonal step, both inside their palace. An elephant moves two intersections diagonally if the midpoint is clear and stays on its own side of the river.",
          "A horse moves in an L, but unlike a chess knight it is blocked if the first straight step is occupied. A soldier moves one point forward; once across the river it can also move one point sideways. Soldiers never retreat or promote.",
          "A chariot slides along an open rank or file. A cannon slides the same way to an empty point, but to capture it must jump exactly one intervening piece of either color. For example, a cannon can take an enemy chariot on its line with one soldier between them, but not with zero or two pieces between.",
        ],
      },
      {
        heading: "Mate, stalemate and repeats",
        paragraphs: [
          "If you have no legal move, you lose without the general being captured. On the third occurrence of the same board and turn, a lone player who checked on every one of their moves in that repeat cycle loses; otherwise it is a draw. The game also draws after 60 moves each with no capture or forward soldier move. Moving a soldier sideways does not reset that count unless it captures.",
        ],
      },
    ],
  },
  gomoku: {
    goal: "Be the first to make an unbroken line of five or more stones of your color.",
    sections: [
      {
        heading: "One stone each",
        paragraphs: [
          "Black opens on an empty 15×15 board. On your turn, place one stone at any vacant intersection. Tap the point, or use the arrow keys and press Enter or Space. Once down, stones do not move or get captured.",
        ],
      },
      {
        heading: "Complete the line",
        paragraphs: [
          "Horizontal, vertical and diagonal lines all count. If putting a stone into the gap between three of yours on one side and two on the other makes six in a row, you win: the freestyle rules allow longer lines for either color. There are no restricted opening moves or passes. A full board with no winner is a draw.",
        ],
      },
    ],
  },
  holdem: {
    goal: "Win pots by making the best five-card hand or being the last player who has not folded. Chips are play points only, with no cash value or rebuys.",
    sections: [
      {
        heading: "Blinds and the deal",
        paragraphs: [
          "Tables seat 2–8 players, including you. Play with up to seven bots, invite friends, or open a public table.",
          "Everyone starts with 1,000 chips. The small and big blinds are 5 and 10; they are forced contributions before play. Each player gets two private cards. Community cards appear as the three-card flop, the turn and the river, with a round of play before the flop and after each reveal.",
          "Before the flop, play starts after the big blind. Later it starts after the dealer button. With two players, the button posts the small blind and acts first before the flop, last afterward.",
        ],
      },
      {
        heading: "Use the action buttons",
        bullets: [
          "Check if you have nothing to call. If someone has put in more, Call to match it (or put in all your remaining chips if you are short), Fold to give up the pot, or Raise when allowed.",
          "A Bet starts the action for at least 10 play chips unless you are all-in for less. A full Raise increases the current bet by at least the last full bet or raise size, with a minimum increase of 10 chips. Enter your new total for this round, not just the extra chips. A short all-in may not reopen raising for someone who already acted.",
        ],
      },
      {
        heading: "Showdown and the match",
        paragraphs: [
          "If everyone else folds, the last player takes the pot without revealing their cards. If no decisions remain with multiple players still in, the rest of the board is dealt. At showdown, use your best five cards from the board and your hand; you can use both, one, or neither of your private cards.",
          "From low to high: high card, pair, two pair, three of a kind, straight, flush, full house, four of a kind, straight flush. An ace can be low in A-2-3-4-5. Suits do not break ties. Tied best hands split a pot; with unequal all-ins, each side pot is only for players who put chips into it and have not folded.",
          "Choose Next hand after the pot is settled. Players without chips sit out. The last player with chips wins the match.",
        ],
      },
    ],
  },
  solitaire: {
    goal: "Build four foundations, one for each suit, from ace through king.",
    sections: [
      {
        heading: "Work the seven columns",
        paragraphs: [
          "The deal starts with one face-up card in each of seven columns. Select a face-up card, then a marked destination; you move that card and the face-up run below it. Build downward in alternating colors: a red 6 can go on a black 7. Only a king, alone or leading a run, can fill an empty column. A newly uncovered top card flips automatically.",
          "Tap the face-down stock to reveal one card to the waste. Only the top waste card can move. When the stock is empty, choose Recycle to put the waste back into stock in order. You can do this as often as needed.",
        ],
      },
      {
        heading: "Build the foundations",
        paragraphs: [
          "Move an available ace to start its suit, then add the 2, the 3, and so on. You can bring a top foundation card back into a column if it fits there. Complete all four suits to win. There is no undo, and not every deal is guaranteed to be solvable.",
        ],
      },
    ],
  },
  sudoku: {
    goal: "Fill the 9×9 grid so each row, column and 3×3 box contains the digits 1 through 9 exactly once.",
    sections: [
      {
        heading: "Read the clues",
        paragraphs: [
          "Choose Easy, Standard or Hard for more or fewer starting numbers. The printed numbers cannot change. Start with a nearly full row: if 7 is the only digit missing and the column and box allow it, enter 7 in the blank.",
          "Tap a square, then a number on the keypad. With the grid focused, use arrows to move and press Enter or Space to select a square, then type 1 through 9. Use Clear square, 0, Delete or Backspace to remove an entry.",
        ],
      },
      {
        heading: "Check and finish",
        paragraphs: [
          "The board marks repeated numbers in a row, column or box. A wrong entry that creates no repeat is not flagged. Get a hint fills or corrects one editable square; you can still change it afterward. The puzzle ends when the grid is correct. The move count includes changes, clears and hints.",
        ],
      },
    ],
  },
  "word-tiles": {
    goal: "Score more than your opponent by building connected words and making good use of premium squares.",
    sections: [
      {
        heading: "Play a word",
        paragraphs: [
          "New games use Duel: a 15×15 board and seven tiles per rack. The creator opens with a word of at least two letters across the center star. In Duel the star does not double the word.",
          "Tap a tile in your rack, tap an empty square, and choose Submit word when ready. Arrows and Enter work on the board too. New tiles must be in one row or column, with no gaps unless an existing tile fills them. After the opening, at least one new tile must share an edge with a tile already on the board. Every new or extended word of two or more letters, including any cross words, must be accepted by the game's word list.",
        ],
      },
      {
        heading: "Duel scoring and ending",
        bullets: [
          "Count the face values in each word. Newly covered letter premiums apply first, then word premiums. A new premium counts for each word through it that turn, but never again. Choose a letter for a blank; it stays worth zero even on a letter premium. Playing all seven tiles earns 35 extra points.",
          "Refill while tiles remain. You can instead pass or exchange up to the number of tiles left in the bag, limited by your rack. Either uses a turn and scores nothing.",
          "The game ends when someone empties their rack with an empty bag, or after three scoreless turns in a row once either player has scored. Going out takes the value of the other player's leftovers from their score and adds it to yours. A scoreless ending leaves totals as they are. Highest total wins; equal scores draw.",
        ],
      },
      {
        heading: "Saved Quick and Classic games",
        bullets: [
          "Classic keeps its own tile values, a double-word center, and a 50-point bonus for using seven tiles. The bag must have at least seven tiles to exchange. Six scoreless turns in a row end play; unused tiles are deducted even when no one goes out.",
          "Quick uses an 11×11 board and six tiles per rack, with no blanks, premiums or rack bonus. Each additional word in the same play adds two points. Swap at most three tiles if the bag has enough. Four turns without placing tiles end the game; unused tile values are deducted without transferring them to the player who went out.",
        ],
      },
    ],
  },
  farkle: {
    goal: "Build the highest banked total. Reaching 10,000 starts a final round, so getting there first does not guarantee a win.",
    sections: [
      {
        heading: "Roll, keep, then decide",
        paragraphs: [
          "Start with six dice. Tap a scoring selection and choose Keep; every selected die must score as part of that selection. For example, take three 2s and one 5 for 250. Dice kept on earlier rolls never form a combination with this roll.",
          "Roll the unkept dice to try for more, or Bank and end your turn. Your first bank must be at least 500; later banks can be any positive score. Keep every die in the roll for hot dice: you can roll all six again. If a roll has no scoring dice or combination, it is a Farkle: lose the turn's unbanked points and pass automatically.",
        ],
      },
      {
        heading: "What scores on one roll",
        bullets: [
          "Single 1s score 100 each; single 5s score 50 each. Three 1s score 300; any other triple scores 100 times its face.",
          "Four, five or six of a kind score 1,000, 2,000 or 3,000. Use the actual count you kept: four 5s score 1,000, not a triple plus one.",
          "A straight from 1 to 6, three different pairs, or four of a kind plus a different pair score 1,500. Two different triples score 2,500. These six-dice combinations replace the points for their parts.",
        ],
      },
      {
        heading: "The final round",
        paragraphs: [
          "Once someone banks 10,000 or more, every other player gets one last turn. The highest total wins; tied leaders share the win. If the 24th roll of a turn scores, keep dice and bank rather than rolling again.",
        ],
      },
    ],
  },
  backgammon: {
    goal: "Bring all 15 of your checkers home, then be the first to take them all off the board.",
    sections: [
      {
        heading: "Roll and move",
        paragraphs: [
          "The two sides race in opposite directions: Ivory moves toward point 1 and Umber toward point 24. To start, each side rolls one die; ties reroll and the higher roller plays both numbers. On later turns select Roll dice. Doubles give four moves of that number.",
          "Tap a highlighted checker, then its destination, or use arrows and Enter or Space. Each step spends one die. For example, with 3 and 5, you can move two different checkers or use both numbers on one checker if both landings are legal.",
        ],
        bullets: [
          "Two or more opposing checkers block a point. Landing on a single opposing checker hits it to the bar. If you have any on the bar, bring them into the opponent's home board before moving other checkers.",
          "Use as many dice as possible. If you can use either of two different numbers but not both, use the larger. The highlighted steps already account for this. Choose Pass turn if none can be played.",
        ],
      },
      {
        heading: "Bear off",
        paragraphs: [
          "Once all remaining checkers are in your home board, a die can take off a checker that far from the end. You may use a higher number to take off your farthest checker if none is farther back. You may also move within the home board. If you get hit, return the checker home before taking more off.",
          "The first player to bear off all 15 wins the game. There is no doubling cube, extra award for a gammon or backgammon, or match scoring.",
        ],
      },
    ],
  },
  "big-two": {
    goal: "Be the first to empty your hand. A game is one deal with no points carried forward.",
    sections: [
      {
        heading: "Lead, follow or pass",
        paragraphs: [
          "Each player gets 13 cards. The player with the three of diamonds must include it in the opening play, even if they play it alone. Select cards in your hand and choose Play selected.",
          "To follow, play the same number of cards and beat the last play, or choose Pass. Passing does not take you out of the trick: if play comes back to you after a higher play, you can respond. Three passes in a row clear the trick, and the last person who played leads any legal combination. You cannot pass on a lead.",
        ],
      },
      {
        heading: "Compare combinations",
        bullets: [
          "Ranks rise from 3 through ace, with 2 highest. Suits rise from diamonds to clubs, hearts and spades. Singles, same-rank pairs and same-rank triples compare their top card, rank first then suit. For instance, a 7 of hearts beats a 7 of clubs.",
          "Five-card plays rise in this order: straight, flush, full house, four of a kind with a fifth card, straight flush. Straights are five consecutive ranks from 3 through ace, with no 2s or wraps.",
          "Compare straights by their top card and flushes from the top card down, using rank then suit. For a full house compare the triple, and for four of a kind compare the rank of the four. The play must be strictly higher.",
        ],
      },
    ],
  },
  "koi-koi": {
    goal: "Capture scoring sets of flower cards and bank more points than your opponent over six rounds.",
    sections: [
      {
        heading: "Match by month",
        paragraphs: [
          "The Hanafuda deck has four cards for each of the 12 months. Start a round with eight cards each and eight face-up on the table; the dealer opens. Select one card from your hand. Then the top stock card flips and is matched against the field as it stands after your first play.",
          "For either card, match the month, not the picture type. With no match, leave it on the field. With one match, collect both. If two cards match, tap one of the marked matches; if three match, collect all four cards of that month.",
        ],
      },
      {
        heading: "Scoring sets (yaku)",
        bullets: [
          "Only your best Bright set counts: five Brights score 10, four score 8 without Rainman or 7 with him, and three without Rainman score 5.",
          "Boar, Deer and Butterfly score 5, plus 1 per extra Animal. Otherwise, five Animals score 1, plus 1 per extra. The bridge and the sake cup also count as Animals.",
          "The three red poetry ribbons or the three blue ribbons score 5; both sets together score 10. Add 1 for each ribbon beyond the named set or sets. Without a named set, five ribbons score 1, plus 1 per extra.",
          "Ten Plains score 1, plus 1 per extra; the sake cup also counts as a Plain. The cup scores 5 with the Cherry Curtain and 5 with the Pampas Moon; both can count with the same cup.",
        ],
      },
      {
        heading: "Bank or risk another turn",
        paragraphs: [
          "After the hand play and the flip, you may Bank points if you have a scoring set. Instead, if you have another card left and nobody has called this round, you may call Koi-Koi. That gives up this chance to bank: you must increase your subtotal to bank later, and your opponent can end the round first.",
          "Banking ends the round. Double a subtotal of 7 or more, and double again if your opponent called Koi-Koi. If both hands run out without a bank, neither scores. The winner deals next, or the deal passes on a draw. Highest total after six rounds wins; equal totals tie.",
        ],
      },
    ],
  },
  "jade-harbors": {
    goal: "Build a canal network and be first to reach 8 points with piers and warehouses.",
    sections: [
      {
        heading: "Set your first piers",
        paragraphs: [
          "Each player places a free pier and a route touching it, then does it again in reverse player order. Leave at least one open site between buildings. Your second pier gives you one material from each neighboring producing hex; the first gives none.",
        ],
      },
      {
        heading: "Roll, build and trade",
        paragraphs: [
          "Choose Roll dice once. Add the two dice. Each matching tile pays one material to every adjacent pier and two to every adjacent warehouse, including opponents'. You can hold 12 of each material. A 7 produces nothing but improves the market rate for that turn.",
          "After rolling, pick a build, choose a marked site or route on the map or in the list, then confirm. You may build and trade in any order before choosing End turn.",
        ],
        bullets: [
          "A route costs 1 timber and 1 clay and scores no points. Connect it to your network. It may end at a rival building but cannot continue through it.",
          "A pier costs 1 timber, 1 clay and 1 grain and is worth 1 point. Put it by your own route, still leaving a gap from all buildings. Raise a warehouse on one of your piers for 2 stone and 1 grain; it is worth 2 points total.",
          "Trade once per turn: pay 3 of one material for 1 of another, or pay 2 for 1 after rolling a 7.",
        ],
      },
      {
        heading: "Settle the match",
        paragraphs: [
          "Reaching 8 points ends the game immediately. If no one gets there by the end of regular turn 120, the highest score wins. Equal high scores are a draw; neither leftover materials nor route length breaks the tie.",
        ],
      },
    ],
  },
  conquest: {
    goal: "Take all 24 territories, or hold the most when the turn limit is reached.",
    sections: [
      {
        heading: "Deploy reinforcements",
        paragraphs: [
          "The six regions each have four territories. The map is dealt among the players, with equal starting troop totals spread across each player's holdings. On your turn, get one troop for each three territories you hold, rounded down, or a minimum of three, plus two for every region you hold completely.",
          "Choose your territory on the chart or in Orders, set how many troops to send, and confirm. Place all reinforcements before attacking. You can split them across your holdings.",
        ],
      },
      {
        heading: "Attack and occupy",
        paragraphs: [
          "Choose one of your territories and an adjacent enemy territory, then roll one to three attack dice, with at least one troop staying behind. The defender automatically rolls up to three dice, one per troop available.",
          "Compare dice from highest down in pairs, not by their sum. For example, an attack with 6, 4 and 2 against 5 and 4 costs the defender one troop on the first pair and the attacker one on the tie. The extra 2 is ignored.",
          "If the last defender falls, take the territory and move at least one survivor into it, leaving one or more behind. You must occupy it before issuing another order. Occupy even the final capture to win.",
        ],
      },
      {
        heading: "Fortify or end the turn",
        paragraphs: [
          "Choose End attack when done. You may now move troops once between two territories connected by a path you entirely own, leaving at least one behind, or pass. Either ends your turn. Players with no territory are skipped.",
          "If no one owns the full map after 120 turns, the greatest territory count wins. Equal leaders draw, regardless of troop counts.",
        ],
      },
    ],
  },
  "mahjong-solitaire": {
    goal: "Clear all 78 tiles from the four-tier Lantern Stack by matching identical faces.",
    sections: [
      {
        heading: "Choose two free tiles",
        paragraphs: [
          "A free tile has nothing overlapping it from above, even partly, and has an open left or right side. The front and back edges do not matter. Tap two free tiles of the same suit and number; both come off. Use arrows to move among free tiles and Enter or Space to select one; Escape clears your selection.",
        ],
      },
      {
        heading: "If you run out of pairs",
        paragraphs: [
          "Every starting deal can be solved, but a wrong pairing can leave no legal pair. Hint marks a pair without taking it away and does not guarantee a way to finish. Undo restores the last removed pair. Restart deal returns to this exact deal, or choose New game for a different one.",
          "Removing the last pair clears the stack. Practice progress stays in this browser, separate from the Daily Court deal.",
        ],
      },
    ],
  },
  nonograms: {
    goal: "Reveal the picture by making the ink on every row and column match its clues.",
    sections: [
      {
        heading: "Read the runs",
        paragraphs: [
          "Pick a 5×5, 8×8 or 10×10 puzzle. Clues read left to right for a row and top to bottom for a column. Each number is one continuous run of ink. Leave at least one unpainted square between runs. On a five-square row, 2 and 2 means ink the first two and last two squares, with a gap in the middle. A 0 means no ink on that line.",
        ],
      },
      {
        heading: "Ink, rule out or erase",
        paragraphs: [
          "Select Ink, X Empty or Erase and tap a square. X means you have ruled out ink; erasing makes the square undecided again. Tap a clue to highlight its line. Use arrows to navigate, then Enter or Space for your current tool, or I, X and E for direct marks.",
          "Hint can mark a deduction without changing your marks, or tell you that your marks conflict. Undo backs up an edit. You earn the print as soon as every ink run matches its clues; the unpainted squares do not all need X marks. Your puzzles and marks stay in this browser.",
        ],
      },
    ],
  },
  minesweeper: {
    goal: "Reveal every safe tile without opening a mine. Flags help you reason but are not required to win.",
    sections: [
      {
        heading: "Open the field",
        paragraphs: [
          "Beginner uses 10 mines on a 9×9 field; Intermediate has 40 on 16×16; Expert has 99 on 30×16. Your first reveal and all its neighbors are safe. Empty areas open outward automatically.",
          "A number tells you how many of the touching tiles contain mines, including diagonals. If a revealed 1 has just one unopened neighbor, that neighbor must be a mine.",
        ],
      },
      {
        heading: "Reveal, flag or chord",
        paragraphs: [
          "Choose Reveal or Flag and tap a square. Use arrows to move on the grid, Enter or Space to reveal, and F or right-click to flag or unflag. With Reveal selected you can tap an open number, or press # on it, to open every unflagged neighbor when the number of nearby flags matches. This is a chord; a misplaced flag can make it hit a mine.",
        ],
      },
      {
        heading: "Modes and results",
        paragraphs: [
          "Classic may require a guess. No Guess searches for a field that can be solved by deduction from the opening. If the search runs out of candidates, retry for a new field.",
          "Opening a mine ends the attempt. Clear every safe tile to win. Hint can suggest a deduction without playing it; receiving a suggestion takes the field out of best-time contention. Unassisted best times are tracked separately for each difficulty and mode in this browser.",
        ],
      },
    ],
  },
  "lantern-run": {
    goal: "Stay on the canal course as long as you can and collect lanterns for extra points.",
    sections: [
      {
        heading: "Dodge in three lanes",
        paragraphs: [
          "Choose Start run. You move forward automatically, starting in the middle lane. Left and Right (A and D) change lanes. Up (W) jumps; Down (S) slides. On touch, swipe on the course in the direction you want or tap the four controls.",
          "Move out of a kiln's lane early. Stay in lane and jump just before a gold rail, or slide just before a jade gate. Cross a lit lantern in its lane to collect it. The course speeds up as you go.",
        ],
      },
      {
        heading: "End of a run",
        paragraphs: [
          "There is no finish line: a collision ends your run. Score one point per full meter and 25 per lantern. Only finished runs count toward the best score in this browser. Choose Run again to start fresh.",
          "Pause with P, Esc or the Pause button. Hiding the tab pauses too. Resume run picks up where you stopped.",
        ],
      },
    ],
  },
  "seal-dash": {
    goal: "Get the seal to the final flag to clear the course.",
    sections: [
      {
        heading: "Jump and fly",
        paragraphs: [
          "Pick Ink Steps or Kite Pass and choose Start course. The seal moves forward on its own. Tap to jump, or hold the painting or the action button to jump again on landing. With the action button focused, use Space, Up, W or Enter.",
          "Ink Steps is all jumps. To use the optional gold ring, release and press again while airborne near it for a second bounce. Holding the first jump through the ring does not trigger it.",
          "Kite Pass starts with jumps. At the jade portal the seal changes into a kite. Hold to climb and release to dive; aim through the gaps between the shutters.",
        ],
      },
      {
        heading: "Clear or retry",
        paragraphs: [
          "Hitting teeth, shutters or the top or bottom flight boundary ends an attempt. Retry starts the same course over. Pause with P, Esc or Pause; leaving the active tab also pauses until you choose Continue.",
          "Reaching the flag records a 100% clear. Your best percentage, including attempts that ended in a crash, is kept per course in this browser. Replay a course or pick another and start a fresh attempt.",
        ],
      },
    ],
  },
  "daily-court": {
    goal: "Clear both daily puzzles to earn a full day in your personal play record.",
    sections: [
      {
        heading: "Two challenges",
        bullets: [
          "Xiangqi: you play Red and get one move to checkmate Black. Pick a piece and a legal destination. A legal move that does not mate sends you back to the same position to try again. Stalemate does not count, even though it wins in a regular match.",
          "Mahjong Solitaire: clear the day's 78-tile stack by matching free pairs. Hint and Undo work as in practice. Restart today's deal returns all the tiles to the same arrangement; it is not a new random deal.",
        ],
      },
      {
        heading: "When the day changes",
        paragraphs: [
          "Everyone on the same release gets the same challenges for the UTC date. The game reads the date from your device clock. The new edition starts at midnight UTC, not local midnight, and the page checks the date again when you return to it. An unfinished deal does not carry into the next day's edition.",
          "Replay or restart today's challenges without losing a clear you already earned. Daily attempts and practice saves are separate.",
        ],
      },
      {
        heading: "Your play record",
        paragraphs: [
          "See each challenge's clears over the last 14 UTC days and streaks within the last 30. Only days with both clears count toward a streak. A streak that ended yesterday stays current until today ends.",
          "There is no sign-in, sync or leaderboard. Progress and records stay in this browser for this copy of Jade Court; with storage unavailable, they last only while the page is open.",
        ],
      },
    ],
  },
};
