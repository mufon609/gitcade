import { definePlaytest } from "@gitcade/sdk/playtest";

/** Follows the ball with the left paddle. */
export default definePlaytest({
  seconds: 180,
  outcome: (w) => (w.state.winner === "left" ? "win" : w.state.winner === "right" ? "lose" : null),
  bots: {
    tracker: {
      expect: "win",
      play: (p) => {
        const me = p.world.byId("leftPaddle");
        const ball = p.world.byId("ball");
        if (!me || !ball) return;
        const d = ball.cy - me.cy;
        p.hold(...(d > 12 ? ["KeyS"] : d < -12 ? ["KeyW"] : []));
      },
    },
  },
});
