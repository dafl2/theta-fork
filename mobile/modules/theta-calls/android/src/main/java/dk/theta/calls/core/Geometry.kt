// Ported from ios/Core/Geometry.swift at 6dac27d9e (the types serve PipGeometry; the rest is iOS's floating views, kept as the twin)
package dk.theta.calls.core

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Where the call's floating views go (iOS ref §3.4, §3.5, §3.11): the local PiP, the minimised call window,
 * the remote video's fit. Android's own self-PiP is `PipGeometry` (corners, appendix §3.11) on these types.
 */
object Geometry {
    data class Point(val x: Double, val y: Double)
    data class Size(val width: Double, val height: Double)
    /** per second */
    data class Vector(val dx: Double, val dy: Double)
    data class Insets(val top: Double, val left: Double, val bottom: Double, val right: Double)

    data class Rect(val x: Double, val y: Double, val width: Double, val height: Double) {
        val minX get() = x
        val minY get() = y
        val maxX get() = x + width
        val maxY get() = y + height
        val midX get() = x + width / 2
        val midY get() = y + height / 2

        fun inset(i: Insets) = Rect(x + i.left, y + i.top, max(0.0, width - i.left - i.right), max(0.0, height - i.top - i.bottom))
    }

    enum class Fit { FILL, FIT }

    val pip = Size(90.0, 160.0)
    val pipExpanded = Size(170.0, 300.0)
    val minimised = Size(90.0, 160.0)
    /** A group's PiP with more than one person: 72 tall at 9:16 (spec §7.3). */
    val groupPip = Size(40.5, 72.0)

    /**
     * Where a released PiP comes to rest: per-axis velocities under `FLING_MIN_VELOCITY` count as 0; it travels
     * along the rest until it meets the first bounds edge, then goes to the nearer side edge, at that height,
     * kept inside the bounds. [origin] is its top-left.
     */
    fun projectToEdge(origin: Point, velocity: Vector, size: Size, bounds: Rect): Point {
        val minV = CallConstants.FLING_MIN_VELOCITY.toDouble()
        val vx = if (abs(velocity.dx) < minV) 0.0 else velocity.dx
        val vy = if (abs(velocity.dy) < minV) 0.0 else velocity.dy
        val left = bounds.minX
        val right = max(left, bounds.maxX - size.width)
        val top = bounds.minY
        val bottom = max(top, bounds.maxY - size.height)
        val x0 = min(right, max(left, origin.x))
        val y0 = min(bottom, max(top, origin.y))
        fun time(p: Double, v: Double, lo: Double, hi: Double) = if (v > 0) (hi - p) / v else if (v < 0) (lo - p) / v else Double.POSITIVE_INFINITY
        val t = min(time(x0, vx, left, right), time(y0, vy, top, bottom))
        val x = if (t.isFinite()) x0 + vx * t else x0
        val y = if (t.isFinite()) y0 + vy * t else y0
        return Point(if (x + size.width / 2 < bounds.midX) left else right, min(bottom, max(top, y)))
    }

    /**
     * The local PiP's area: the screen less the safe areas and margins of 16 top and bottom, 20 left and right;
     * with the controls showing, from 46 − 14 above the header's bottom to 14 above the sheet.
     */
    fun pipBounds(screen: Rect, safe: Insets, controlsVisible: Boolean, headerHeight: Double, sheetHeight: Double): Rect {
        val base = screen.inset(Insets(safe.top + 16, safe.left + 20, safe.bottom + 16, safe.right + 20))
        if (!controlsVisible) return base
        val top = max(base.minY, screen.minY + headerHeight - 46 + 14)
        val bottom = min(base.maxY, screen.maxY - sheetHeight - 14)
        return Rect(base.x, top, base.width, max(0.0, bottom - top))
    }

    /** The minimised call's area: the screen less the safe areas, 56 for the tab bar or composer (on the keyboard when it is up), inset 4. */
    fun minimisedBounds(screen: Rect, safe: Insets, keyboard: Double): Rect =
        screen.inset(Insets(safe.top + 4, safe.left + 4, max(safe.bottom, keyboard) + 56 + 4, safe.right + 4))

    /** The top-left of a [size] box in the corner of [r] nearest to [p]. */
    fun nearestCorner(p: Point, r: Rect, size: Size): Point =
        Point(if (p.x < r.midX) r.minX else r.maxX - size.width, if (p.y < r.midY) r.minY else r.maxY - size.height)

    /** Fill, unless the other video is clearly portrait where we are landscape (or the reverse): then fit. */
    fun remoteFit(remote: Size, local: Size): Fit {
        if (remote.width <= 0 || remote.height <= 0 || local.width <= 0 || local.height <= 0) return Fit.FILL
        val ratio = max(remote.width, remote.height) / min(remote.width, remote.height)
        if (ratio <= 1.2) return Fit.FILL
        return if ((remote.height >= remote.width) == (local.height >= local.width)) Fit.FILL else Fit.FIT
    }

    /** The bounds changed (the controls showed or hid): a PiP on their top or bottom edge stays on it, on its side edge stays on it, and it stays inside. */
    fun follow(origin: Point, size: Size, from: Rect, to: Rect): Point {
        val near = 0.5
        var x = origin.x
        var y = origin.y
        if (abs(origin.y - from.minY) < near) y = to.minY else if (abs(origin.y + size.height - from.maxY) < near) y = to.maxY - size.height
        if (abs(origin.x - from.minX) < near) x = to.minX else if (abs(origin.x + size.width - from.maxX) < near) x = to.maxX - size.width
        val right = max(to.minX, to.maxX - size.width)
        val bottom = max(to.minY, to.maxY - size.height)
        return Point(min(right, max(to.minX, x)), min(bottom, max(to.minY, y)))
    }

    /** A spring's initial velocity, in distances per second: the release speed over the way left to go. */
    fun springVelocity(from: Point, to: Point, velocity: Vector): Double {
        val distance = hypot(to.x - from.x, to.y - from.y)
        if (distance <= 0.5) return 0.0
        return hypot(velocity.dx, velocity.dy) / distance
    }
}
