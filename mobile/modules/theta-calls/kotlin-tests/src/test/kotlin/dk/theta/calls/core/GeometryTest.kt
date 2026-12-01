package dk.theta.calls.core

import dk.theta.calls.core.Geometry.Insets
import dk.theta.calls.core.Geometry.Point
import dk.theta.calls.core.Geometry.Rect
import dk.theta.calls.core.Geometry.Size
import dk.theta.calls.core.Geometry.Vector
import kotlin.test.Test
import kotlin.test.assertEquals

private typealias G = Geometry

/** A 390×844 iPhone: safe area 47 at the top, 34 at the bottom. */
private val screen = Rect(0.0, 0.0, 390.0, 844.0)
private val safe = Insets(top = 47.0, left = 0.0, bottom = 34.0, right = 0.0)
private val bounds = Rect(20.0, 100.0, 350.0, 600.0)
private val pip = Size(90.0, 160.0)

class GeometryTest {
    @Test
    fun slowReleaseSnapsToNearestEdge() {
        // Center x 120 is left of the middle (195): the left edge, at the same height.
        assertEquals(Point(20.0, 300.0), G.projectToEdge(Point(75.0, 300.0), Vector(200.0, -300.0), pip, bounds))
        // Center x 245 is right of it: the right edge (370 − 90).
        assertEquals(Point(280.0, 300.0), G.projectToEdge(Point(200.0, 300.0), Vector(0.0, 0.0), pip, bounds))
    }

    @Test
    fun fastRightFlingLandsRight() {
        assertEquals(Point(280.0, 300.0), G.projectToEdge(Point(20.0, 300.0), Vector(1500.0, 0.0), pip, bounds))
        // Thrown up and right: it travels until the top edge stops it (40 up at 2000/s: 0.02 s, 20 right),
        // lands at the top, then on the nearer side edge.
        assertEquals(Point(20.0, 100.0), G.projectToEdge(Point(20.0, 140.0), Vector(1000.0, -2000.0), pip, bounds))
        assertEquals(Point(280.0, 100.0), G.projectToEdge(Point(100.0, 140.0), Vector(1000.0, -500.0), pip, bounds))
    }

    @Test
    fun yClampsInsideBounds() {
        // Dragged below the bounds' bottom (700 − 160 = 540) and above their top.
        assertEquals(Point(280.0, 540.0), G.projectToEdge(Point(280.0, 650.0), Vector(0.0, 0.0), pip, bounds))
        assertEquals(Point(280.0, 100.0), G.projectToEdge(Point(280.0, 20.0), Vector(0.0, 0.0), pip, bounds))
        // A fast downward fling stops at the bottom.
        assertEquals(Point(280.0, 540.0), G.projectToEdge(Point(280.0, 200.0), Vector(0.0, 3000.0), pip, bounds))
    }

    @Test
    fun velocityUnder500IsZero() {
        // 499/s to the right from the left half stays left; 500 throws it right.
        assertEquals(Point(20.0, 300.0), G.projectToEdge(Point(30.0, 300.0), Vector(499.0, 499.0), pip, bounds))
        assertEquals(Point(280.0, 300.0), G.projectToEdge(Point(30.0, 300.0), Vector(500.0, 0.0), pip, bounds))
    }

    @Test
    fun pipBoundsUseTheMarginsOrTheControls() {
        assertEquals(
            Rect(20.0, 63.0, 350.0, 844.0 - 63 - 50),
            G.pipBounds(screen, safe, controlsVisible = false, headerHeight = 190.0, sheetHeight = 140.0),
        )
        // Controls showing: top = 190 − 46 + 14, bottom = 140 + 14 above the screen's bottom.
        assertEquals(
            Rect(20.0, 158.0, 350.0, 844.0 - 154 - 158),
            G.pipBounds(screen, safe, controlsVisible = true, headerHeight = 190.0, sheetHeight = 140.0),
        )
    }

    @Test
    fun minimisedBoundsLeave56ForComposer() {
        assertEquals(Rect(4.0, 51.0, 382.0, 844.0 - 34 - 56 - 4 - 51), G.minimisedBounds(screen, safe, keyboard = 0.0))
        // The keyboard covers the home indicator: the composer sits on the keyboard.
        assertEquals(Rect(4.0, 51.0, 382.0, 844.0 - 336 - 56 - 4 - 51), G.minimisedBounds(screen, safe, keyboard = 336.0))
    }

    @Test
    fun nearestCornerAnchorsTheExpandedPip() {
        val big = Size(170.0, 300.0)
        assertEquals(Point(200.0, 100.0), G.nearestCorner(Point(325.0, 180.0), bounds, big))
        assertEquals(Point(20.0, 400.0), G.nearestCorner(Point(65.0, 620.0), bounds, big))
    }

    @Test
    fun squareishRatioFills() {
        assertEquals(Geometry.Fit.FILL, G.remoteFit(Size(640.0, 600.0), Size(390.0, 844.0)))
        assertEquals(Geometry.Fit.FILL, G.remoteFit(Size(720.0, 1280.0), Size(390.0, 844.0)))
        // No frame yet: fill.
        assertEquals(Geometry.Fit.FILL, G.remoteFit(Size(0.0, 0.0), Size(390.0, 844.0)))
    }

    @Test
    fun crossedOrientationFits() {
        assertEquals(Geometry.Fit.FIT, G.remoteFit(Size(1280.0, 720.0), Size(390.0, 844.0)))
        assertEquals(Geometry.Fit.FIT, G.remoteFit(Size(720.0, 1280.0), Size(844.0, 390.0)))
    }

    @Test
    fun followKeepsTheEdgeItTouches() {
        val shown = Rect(20.0, 158.0, 350.0, 532.0)
        val hidden = Rect(20.0, 63.0, 350.0, 731.0)
        // At the top: stays at the top.
        assertEquals(Point(280.0, 63.0), G.follow(Point(280.0, 158.0), pip, shown, hidden))
        // At the bottom: stays at the bottom (794 − 160).
        assertEquals(Point(20.0, 634.0), G.follow(Point(20.0, 530.0), pip, shown, hidden))
        // In between: keeps its height, clamped.
        assertEquals(Point(280.0, 300.0), G.follow(Point(280.0, 300.0), pip, shown, hidden))
        assertEquals(Point(280.0, 158.0), G.follow(Point(280.0, 100.0), pip, hidden, shown))
    }

    @Test
    fun springVelocityIsSpeedOverDistance() {
        assertEquals(4.0, G.springVelocity(Point(0.0, 0.0), Point(300.0, 400.0), Vector(1200.0, 1600.0)), 0.0001)
        assertEquals(0.0, G.springVelocity(Point(5.0, 5.0), Point(5.0, 5.0), Vector(1200.0, 0.0)))
    }
}
