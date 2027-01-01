using System.Windows;
using System.Windows.Media;

namespace Milori;

// The film with which the window opens. All that is seen is a function of time: nothing is remembered from one frame to the next, so any
// moment can be drawn by itself. Sizes are in units of the window (WPF), times in seconds.
static class Film
{
    // The symbol, on a square of 64
    const string LeftPage = "M4 6L28 30V58H4Z", RightPage = "M60 6V58H36V30Z", Diamond = "M32 4L44 16L32 28L20 16Z";
    // The name, 2755 wide and 803 high, its feet at 793; and the dot of an i, where the first one has it
    const string Word = "M0 793 147 740.1V556Q147 457 142.5 386Q141.1 364.2 139 342.7L310 612H377L553.7 338.8Q551.1 365.3 549.5 392Q545 465 545 556V793L692 740.1V93H560L346.6 434.6L137 93H0ZM885 793 1027 741.9V264L885 315.1ZM1187 793 1329 741.9V53L1187 104.1ZM1723 803Q1804 803 1867 767.5Q1930 732 1966.5 670Q2003 608 2003 529Q2003 449 1966.5 386.5Q1930 324 1867 288.5Q1804 253 1723 253Q1642 253 1579 288.5Q1516 324 1479.5 386.5Q1443 449 1443 529Q1443 608 1479.5 670Q1516 732 1579 767.5Q1642 803 1723 803ZM1723 680Q1684 680 1652.5 660Q1621 640 1603.5 606Q1586 572 1587 529Q1586 484 1603.5 450Q1621 416 1652.5 396Q1684 376 1723 376Q1762 376 1793 395.5Q1824 415 1841.5 449.5Q1859 484 1858 529Q1859 572 1841.5 606Q1824 640 1793 660Q1762 680 1723 680ZM2116 793 2259 741.5V520Q2259 494 2267.5 473Q2276 452 2291.5 436.5Q2307 421 2327.5 412.5Q2348 404 2371 404Q2389 404 2406.5 408.5Q2424 413 2435 418L2473 263Q2462 258 2446.5 255.5Q2431 253 2413 253Q2373 253 2336.5 272.5Q2300 292 2273.5 325Q2263.6 337.4 2255.5 350.7L2253 264L2116 313.3ZM2572 793 2714 741.9V264L2572 315.1Z";
    const string WordDot = "M962 0 1068 106 962 212 856 106Z";

    public const double Hold = 1.56;
    public const double Doors = .45;

    // The origin is on the spine. Keep the name on the same axis in portrait and landscape.
    const double TypeScale = 76.0 / 2854, WordWidth = 2755 * TypeScale, TypeTop = 72;
    const double DotX = (962 - 1377.5) * TypeScale, LastX = (2649 - 1377.5) * TypeScale, DotY = TypeTop + 106 * TypeScale;
    const double Centre = (4 + TypeTop + 803 * TypeScale) / 2;
    const double Lift = .62, Bound = 1.01;
    static readonly Brush Paper = Fixed(new SolidColorBrush(Color.FromRgb(244, 247, 245)));
    static readonly Brush Ink = Fixed(new SolidColorBrush(Color.FromRgb(63, 214, 155)));
    static readonly Brush Light = Fixed(new RadialGradientBrush(
        Color.FromRgb(142, 241, 201), Color.FromRgb(63, 214, 155)));
    static readonly Geometry Left = Fixed(Geometry.Parse(LeftPage)), Right = Fixed(Geometry.Parse(RightPage)),
        Mark = Fixed(Geometry.Parse(Diamond)), Name = Fixed(Geometry.Parse(Word)), Dot = Fixed(Geometry.Parse(WordDot));
    static readonly Geometry West = Fixed(new RectangleGeometry(new Rect(-200, -200, 200, 400))),
        East = Fixed(new RectangleGeometry(new Rect(0, -200, 200, 400)));

    static T Fixed<T>(T value) where T : Freezable { value.Freeze(); return value; }
    static double Part(double t, double a, double b) => Math.Clamp((t - a) / (b - a), 0, 1);
    static double Smooth(double u) => u * u * (3 - 2 * u);
    static double Ease(double t, double a, double b) => Smooth(Part(t, a, b));
    static Point Mix(Point a, Point b, double u) => a + (b - a) * u;

    // Five cubic spans. Each column across the two edges is a cut of the broad nib.
    // The third span ends where the black of the gutter will enter the downstroke.
    static readonly Point[] Upper = [
        new(-76,53), new(-69,47), new(-63,48), new(-49,39),
        new(-35,30), new(-25,10), new(-13,10),
        new(-2,10), new(1,22), new(7,32),
        new(13,42), new(17,48), new(28,48),
        new(41,48), new(58,28), new(68,11)
    ];
    static readonly Point[] Lower = [
        new(-76,53), new(-69,56), new(-61,49), new(-49,41),
        new(-34,31), new(-27,18), new(-21,18),
        new(-14,18), new(-12,30), new(-6,40),
        new(0,50), new(8,56), new(21,56),
        new(41,56), new(61,32), new(68,11)
    ];
    readonly record struct Pose(Geometry Shape, Point Tip);
    // A fixed set of vector poses. Each is frozen once, only if displayed.
    // No playback cursor, time deltas or dependence on which frames ran before.
    const int Steps = 640;
    static Lazy<T>[] Poses<T>(Func<int, T> build) => Enumerable.Range(0, Steps + 1)
        .Select(i => new Lazy<T>(() => build(i))).ToArray();
    static readonly Lazy<Pose>[] Writing = Poses(Write);

    static Pose Write(int index)
    {
        double progress = index * 5.0 / Steps;
        int span = Math.Min(4, (int)progress), i = 3 * span;
        double u = progress - span;
        // Subdivide the last cubic at the pen. The two new endpoints stay inside the diamond.
        (Point, Point, Point) Cut(Point[] p)
        {
            Point a = Mix(p[i], p[i+1], u), b = Mix(p[i+1], p[i+2], u), c = Mix(p[i+2], p[i+3], u);
            Point d = Mix(a, b, u);
            return (a, d, Mix(d, Mix(b, c, u), u));
        }
        var (a, b, top) = Cut(Upper);
        var (c, d, bottom) = Cut(Lower);
        var path = new StreamGeometry();
        using (var s = path.Open())
        {
            s.BeginFigure(Upper[0], true, true);
            for (int j = 0; j < i; j += 3)
                s.BezierTo(Upper[j+1], Upper[j+2], Upper[j+3], false, false);
            s.BezierTo(a, b, top, false, false);
            s.LineTo(bottom, false, false);
            s.BezierTo(d, c, Lower[i], false, false);
            for (int j = i; j > 0; j -= 3)
                s.BezierTo(Lower[j-1], Lower[j-2], Lower[j-3], false, false);
        }
        return new(Fixed(path), Mix(top, bottom, .5));
    }

    // The corners lift before the paper flattens. At the turn it has a bent spine
    // and two arched leaves. Tangents on either side of the fold are independent.
    static readonly Point[] Crest = [
        new(-45,18), new(-40,15), new(-35,14), new(-30,14),
        new(-25,14), new(-20,16), new(-15,19),
        new(-10,22), new(-5,27), new(0,33),
        new(10,21), new(20,14), new(30,14),
        new(35,14), new(40,15), new(45,18)
    ];
    static readonly Point[] Hem = [
        new(-45,50), new(-40,47), new(-35,46), new(-30,46),
        new(-25,46), new(-20,47), new(-15,49),
        new(-10,51), new(-5,54), new(0,58),
        new(10,50), new(20,46), new(30,46),
        new(35,46), new(40,47), new(45,50)
    ];
    static readonly Point[] TopEdge = [
        new(-28,6), new(-26,8), new(-24,10), new(-22,12),
        new(-20,14), new(-18,16), new(-16,18),
        new(-12,22), new(-8,26), new(0,30),
        new(8,26), new(12,22), new(16,18),
        new(20,14), new(24,10), new(28,6)
    ];
    static readonly Point[] Foot = [
        new(-28,58), new(-26,58), new(-24,58), new(-22,58),
        new(-20,58), new(-18,58), new(-16,58),
        new(-12,58), new(-8,58), new(0,58),
        new(8,58), new(12,58), new(16,58),
        new(20,58), new(24,58), new(28,58)
    ];
    static readonly Lazy<Geometry>[] Binding = Poses(Bind);

    static Geometry Bind(int index)
    {
        double u = (double)index / Steps;
        double curl = Ease(u, 0, .72), flat = u * u, crease = Ease(u, .25, .55);
        var path = new StreamGeometry();
        using (var s = path.Open())
        {
            if (u <= .6) Page(0, 15);
            else { Page(0, 9); Page(9, 15); }
            void Page(int start, int end)
            {
                Point Edge(Point[] from, Point[] arch, Point[] to, int j)
                {
                    Point At(int k) => Mix(Mix(from[k], arch[k], curl), to[k], flat);
                    var p = At(j);
                    // Preserve a common tangent until the wave has a visible fold.
                    if (j is 8 or 10 && crease < 1)
                    {
                        Vector tangent = (At(10) - At(8)) * .5;
                        p = Mix(At(9) + tangent * (j - 9), p, crease);
                    }
                    if (j == 9) p.X += (start == 9 ? 4 : -4) * Ease(u, .6, 1);
                    return p;
                }
                Point A(int j) => Edge(Upper, Crest, TopEdge, j);
                Point B(int j) => Edge(Lower, Hem, Foot, j);
                s.BeginFigure(A(start), true, true);
                for (int j = start; j < end; j += 3)
                    s.BezierTo(A(j+1), A(j+2), A(j+3), false, false);
                s.LineTo(B(end), false, false);
                for (int j = end; j > start; j -= 3)
                    s.BezierTo(B(j-1), B(j-2), B(j-3), false, false);
            }
        }
        return Fixed(path);
    }

    static void Place(DrawingContext g, double x, double y, double scale = 1) =>
        g.PushTransform(new MatrixTransform(scale, 0, 0, scale, x, y));

    public static void Draw(DrawingContext g, Size size, double t, double wait, double open)
    {
        if (open >= 1) return;
        g.DrawRectangle(Brushes.Black, null, new(size));
        if (t <= 0) return;
        double scale = Math.Min(size.Height / 244, size.Width / 190);
        double half = size.Width / 2, shift = open * half / scale;
        Place(g, half, size.Height / 2 - Centre * scale, scale);
        double release = 1 - Ease(Math.Sqrt(open), 0, .055);
        Point tip = DrawPaper(g, t, shift, release);
        if (release > 0)
        {
            g.PushOpacity(release);
            if (t > 1.005) DrawName(g, t);
            DrawNib(g, tip, t, wait);
            g.Pop();
        }
        g.Pop();
    }

    static Point DrawPaper(DrawingContext g, double t, double shift, double release)
    {
        if (t <= .045) return Upper[0];
        if (t >= Bound)
        {
            Place(g, -32 - shift, 0);
            g.DrawGeometry(Paper, null, Left);
            g.Pop();
            Place(g, -32 + shift, 0);
            g.DrawGeometry(Paper, null, Right);
            g.Pop();
            return Upper[15];
        }

        // Keep a little upward velocity at lift-off. The return starts on the
        // outgoing tangent, so the nib clears the tip without a stop.
        var tip = Upper[15];
        Geometry shape;
        if (t <= Lift)
        {
            double u = Part(t, .045, Lift);
            double progress = Smooth(u) - .24 * u * u * (1 - u);
            var stroke = Writing[(int)Math.Round(Steps * progress)].Value;
            tip = stroke.Tip;
            shape = stroke.Shape;
        }
        else shape = Binding[(int)Math.Round(Steps * Ease(t, Lift, Bound))].Value;

        // On a skip, lift any unfinished pen mark with its nib. Once it reads
        // as a book, carry the two halves on the same cut as the black.
        double leaves = Ease(t, .73, .86);
        if (shift == 0) g.DrawGeometry(Paper, null, shape);
        else if (leaves == 0)
        {
            g.PushOpacity(release);
            g.DrawGeometry(Paper, null, shape);
            g.Pop();
        }
        else
        {
            g.PushOpacity(leaves + release * (1 - leaves));
            Half(West, -shift);
            Half(East, shift);
            g.Pop();
            void Half(Geometry clip, double dx)
            {
                Place(g, dx, 0);
                g.PushClip(clip);
                g.DrawGeometry(Paper, null, shape);
                g.Pop();
                g.Pop();
            }
        }
        return tip;
    }

    static void DrawName(DrawingContext g, double t)
    {
        double type = Ease(t, 1.02, 1.34);
        if (type > 0)
        {
            g.PushOpacity(type);
            Place(g, -WordWidth / 2, TypeTop + 5 * (1 - type), TypeScale);
            g.DrawGeometry(Paper, null, Name);
            g.Pop();
            g.Pop();
        }

        // Two dots come down the spine, one behind the other. Below the feet of the pages they part, each to its own i.
        Fall(Ease(t, 1.005, 1.31), DotX, .69, .99);
        Fall(Ease(t, 1.005, 1.43), LastX, .72, 1);
        void Fall(double drop, double to, double from, double until)
        {
            double dx = to * Ease(drop, from, until), dy = 19 + (DotY - 19) * drop;
            Place(g, dx - 962 * TypeScale, dy - 106 * TypeScale, TypeScale);
            g.DrawGeometry(Ink, null, Dot);
            g.Pop();
        }
    }

    static void DrawNib(DrawingContext g, Point tip, double t, double wait)
    {
        double press = Ease(t, 0, .103);
        double x = tip.X, y = tip.Y;
        if (t > Lift)
        {
            double back = Part(t, Lift, .96), rise = Part(t, Lift, .8);
            x = x * (1 - Smooth(back)) + 21 * back * (1 - back) * (1 - back);
            y = 11 - 18 * Smooth(rise) - 24 * rise * (1 - rise) * (1 - rise)
                + 23 * Ease(t, .8, 1.065);
        }
        // Broaden at the downstroke so the two corners of the cut stay covered.
        double r = 8 * press + 4 * Ease(t, .23, .365) - 6 * Ease(t, .43, Lift)
            + 6 * Ease(t, .72, 1.04);
        Place(g, x - 32 * r / 12, y - 16 * r / 12, r / 12);
        g.DrawGeometry(Ink, null, Mark);
        double light = .52 * (1 - Ease(t, .08, .29)) + .42 * Ease(t, .94, 1.06) * (1 - Ease(t, 1.06, 1.32))
            + .12 * (1 - Math.Cos(wait * 1.85));
        if (light > 0)
        {
            g.PushOpacity(light);
            g.DrawGeometry(Light, null, Mark);
            g.Pop();
        }
        g.Pop();
    }

    public static double Opening(double part)
    {
        // Take up the first sliver as the impression lifts, then part the leaves.
        double u = Part(part, .105, 1);
        double v = 1 - u;
        return .003 * Ease(part, 0, .2) + .997 * (1 - v * v * v * v * (1 + 4 * u + 10 * u * u));
    }
}
