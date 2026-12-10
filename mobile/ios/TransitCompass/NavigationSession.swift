import CoreLocation

struct NavigationSession: Decodable {
    struct Point: Decodable {
        let lat: Double
        let lng: Double

        var coordinate: CLLocation? {
            guard CLLocationCoordinate2DIsValid(.init(latitude: lat, longitude: lng)) else { return nil }
            return CLLocation(latitude: lat, longitude: lng)
        }
    }

    struct Step: Decodable {
        enum Kind: String, Decodable { case walk, board, ride, alight, arrive }
        let kind: Kind
        let title: String
        let target: Point?
        let rideDestination: Point?
    }

    let id: String
    let english: Bool
    let steps: [Step]
    var index: Int
    private(set) var fix: CLLocation?
    private var previous: CLLocation?
    private var boardingStopSeen = false
    private var eligibleSince: Date?

    enum CodingKeys: String, CodingKey { case id, english, steps, index }

    var valid: Bool {
        !id.isEmpty && (2...1025).contains(steps.count) && index >= 0 &&
            index < steps.count - 1 && steps.last?.kind == .arrive
    }

    var arrived: Bool { index == steps.count - 1 }
    var step: Step { steps[index] }

    mutating func move(to next: Int, expected: Int) -> Bool {
        guard expected == index, steps.indices.contains(next), abs(next - index) == 1 else { return false }
        index = next
        resetEvidence()
        return true
    }

    private mutating func resetEvidence() {
        previous = nil
        eligibleSince = nil
        boardingStopSeen = false
    }

    mutating func update(_ location: CLLocation, now: Date) -> (advanced: Bool, nearAlighting: Bool) {
        let time = location.timestamp
        let age = now.timeIntervalSince(time)
        guard !arrived, (-5...30).contains(age), fix.map({ time > $0.timestamp }) ?? true else {
            return (false, false)
        }
        guard (0...60).contains(location.horizontalAccuracy),
              CLLocationCoordinate2DIsValid(location.coordinate),
              let target = step.target?.coordinate else {
            resetEvidence()
            return (false, false)
        }
        fix = location
        if let previous, time.timeIntervalSince(previous.timestamp) > 30 { resetEvidence() }
        let speed = location.speed >= 0 && location.speed.isFinite ? location.speed : previous.map {
            location.distance(from: $0) / time.timeIntervalSince($0.timestamp)
        }
        previous = location
        let gap = location.distance(from: target)
        let nearAlighting = step.kind == .ride && gap <= 250
        var eligible = gap <= (step.kind == .walk ? 40 : 70)
        var duration: TimeInterval = 2
        if step.kind == .board {
            boardingStopSeen = boardingStopSeen || gap <= 60
            if let destination = step.rideDestination?.coordinate, let speed {
                eligible = boardingStopSeen && gap >= 100 && (2.5...55).contains(speed) &&
                    location.distance(from: destination) + 50 < target.distance(from: destination)
            } else {
                eligible = false
            }
            duration = 8
        } else if step.kind == .alight {
            eligible = eligible && (speed.map { $0 <= 2 } ?? false)
            duration = 8
        }
        eligibleSince = eligible ? eligibleSince ?? time : nil
        guard let eligibleSince, time.timeIntervalSince(eligibleSince) >= duration else {
            return (false, nearAlighting)
        }
        let advanced = move(to: index + 1, expected: index)
        return (advanced, nearAlighting)
    }
}
