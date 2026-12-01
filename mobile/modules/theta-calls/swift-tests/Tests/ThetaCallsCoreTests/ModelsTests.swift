import XCTest
@testable import ThetaCallsCore

func fixture(_ name: String) throws -> Data {
    let dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures")
    return try Data(contentsOf: dir.appendingPathComponent(name))
}

final class ModelsTests: XCTestCase {
    func testDecodesCallFixture() throws {
        let e = try Wire.decoder.decode(Envelope<Call>.self, from: fixture("call.json"))
        XCTAssertEqual(e.data.id, 482910537261904)
        XCTAssertEqual(e.data.state, .ringing)
        XCTAssertEqual(e.data.you.answeredHere, false)
        XCTAssertEqual(e.data.expiresAt.timeIntervalSince(e.data.createdAt), 60, accuracy: 0.001)
        XCTAssertEqual(e.meta.state, "s-3")
        XCTAssertNil(e.data.endReason)
    }

    func testDecodesCallJoinWithNullConnection() throws {
        let e = try Wire.decoder.decode(Envelope<CallJoin>.self, from: fixture("call-join-null.json"))
        XCTAssertNil(e.data.connection)
        XCTAssertEqual(e.data.call.endReason, .cancelled)
        XCTAssertNotNil(e.data.call.endedAt)
    }

    func testDecodesCallJoinWithConnection() throws {
        let e = try Wire.decoder.decode(Envelope<CallJoin>.self, from: fixture("call-join.json"))
        XCTAssertEqual(e.data.connection?.url, "wss://livekit.example.test")
        XCTAssertTrue(e.data.call.you.answeredHere)
    }

    func testDecodesProblemCallInProgressWithCallId() throws {
        let p = try Wire.decoder.decode(ProblemEnvelope.self, from: fixture("problem-call-in-progress.json")).error
        XCTAssertEqual(p.code, "callInProgress")
        XCTAssertEqual(p.callId, 482910537261904)
    }
}
