import Link from "next/link";

export default function MissionPage() {
  return (
    <main className="min-h-screen bg-bg text-text">
      <section className="container mx-auto px-4 py-8 max-w-3xl ">
        <div className="mb-6 relative overflow-hidden rounded-xl border border-cyan-400/35 bg-gradient-to-br from-cyan-50 via-surface to-amber-50 p-6 shadow-[0_18px_50px_rgba(8,145,178,0.18)] dark:from-cyan-500/10 dark:via-surface dark:to-amber-500/10 p-6 space-y-5">

          <div
            aria-hidden
            className="pointer-events-none absolute -right-16 -top-24 h-56 w-56 rounded-full bg-cyan-400/20 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-amber-300/20 blur-3xl"
          />


        <h1 className="text-4xl font-bold mb-6">Mission</h1>
          <p className="text-base leading-6 font-bold text-cyan-700 dark:text-cyan-300">
            To dispatch dancers to the club and bring house dance back to its roots in the culture!
          </p>
          
           <div className="pt-2">
            <p className="text-base leading-7 text-text/90">
            House dance has become a global phenomenon. You can find foundational classes in almost any major city. But a much smaller percentage of these cities have access to great parties. As a result, many "house dancers" have never set foot in a club. Yet, the core of house dance can only be found in the places it was created for: a dark room with flashing lights and no eyes to judge you, free to let those feet FLY for hours. It is my mission to help every dancer have a space to find that freedom of expression, that irreplaceable core of house culture.          </p>
        </div>
        <p className="text-base leading-7 text-text/90 font-bold">
DanceDispatch is not an events aggregator. This is a platform built purely on crowdsourced, manually-inputted events from me and my friends in the house scene.             </p>
          
          <p className="text-base leading-7 text-text/90">
This is a hub for dancers and clubheads to share trusted information, preserve memories, and find great experiences (think Beli, but for parties!)           </p>

          <p className="text-base leading-7 text-text/90">
            This is a platform for DIY parties to reach the audience that will appreciate them. 
          </p>

          <p className="text-base leading-7 text-text/90">
This is a tool for clubheads to elevate their soul and art through the joy of dancing.
          </p>


             <p className="text-base leading-7 text-text/90">
              If this mission resonates with you, please consider supporting us by submitting events, sharing our platform, or donating to the Kickstarter (ends Jan 1, 2027!) If you want to contact us for any reason, send an Instagram DM to @dancedipat.ch!           
            </p>

            
          <div className="pt-2">
            <Link href="/" className="text-sm font-semibold text-accent hover:underline">
              Back to Home
            </Link>
          </div>

           </div>
     
      </section>
    </main>
  );
}
